"""CM Sign face service: live selfie check and face matching for identity verification.

Runs next to the app with no internet access, so ID and face images never leave the server.
Reasons returned to the app are short and carry no personal data; they go to the audit log.
"""

import json
import os
from typing import List, Optional

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, UploadFile
from insightface.app import FaceAnalysis

MODEL = os.environ.get("FACE_MODEL", "buffalo_s")
# Selfies of the same person taken in sequence look alike; below this, suspect a swap.
SELFIE_MIN_SIMILARITY = float(os.environ.get("SELFIE_MIN_SIMILARITY", "0.5"))
MAX_BYTES = 8 * 1024 * 1024
# Head movement thresholds, as a fraction of the distance between the eyes (tunable without code changes).
YAW_T = float(os.environ.get("LIVE_YAW", "0.18"))
PITCH_T = float(os.environ.get("LIVE_PITCH", "0.07"))
IDENTITY_MIN = float(os.environ.get("IDENTITY_MIN", "0.45"))
MIN_FRONT_FRAMES = 3
MIN_MOVE_FRAMES = 2

engine = FaceAnalysis(
    name=MODEL,
    root=os.environ.get("INSIGHTFACE_HOME", "/models"),
    allowed_modules=["detection", "recognition"],
    providers=["CPUExecutionProvider"],
)
engine.prepare(ctx_id=-1, det_size=(640, 640))
app = FastAPI(title="cmsign-face")


def decode(data: bytes):
    if not data or len(data) > MAX_BYTES:
        return None
    return cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)


def area(f) -> float:
    return float((f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]))


def best_face(img):
    """Largest face in the image (small on an ID document, large on a selfie)."""
    faces = engine.get(img)
    if not faces:
        return None
    return max(faces, key=area)


def cos(a, b) -> float:
    return float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b)))


@app.get("/health")
def health():
    return {"ok": True, "model": MODEL}


@app.post("/compare")
async def compare(document: UploadFile = File(...), selfie: List[UploadFile] = File(...), min_score: float = Form(0.35)):
    doc_img = decode(await document.read())
    if doc_img is None:
        return {"ok": False, "score": 0, "reason": "unreadable document image"}
    doc_face = best_face(doc_img)
    if doc_face is None:
        return {"ok": False, "score": 0, "reason": "no face found on the document"}

    embeds = []
    for up in selfie:
        img = decode(await up.read())
        face = best_face(img) if img is not None else None
        if face is None:
            return {"ok": False, "score": 0, "reason": "no face found on a selfie"}
        embeds.append(face.normed_embedding)

    for i in range(len(embeds)):
        for j in range(i + 1, len(embeds)):
            if cos(embeds[i], embeds[j]) < SELFIE_MIN_SIMILARITY:
                return {"ok": False, "score": 0, "reason": "selfies look like different people"}

    scores = [max(0.0, cos(doc_face.normed_embedding, e)) for e in embeds]
    score = round(float(np.mean(scores)), 4)
    ok = score >= min_score
    return {"ok": ok, "score": score, "reason": None if ok else "face differs from the document"}


def pose(f):
    """Head direction from the 5 face landmarks (left eye, right eye, nose, mouth left, mouth right, image order).
    yaw < 0: nose towards the left of the image = the person turned to THEIR right (the image is not mirrored).
    lower pitch: nose went up relative to the eyes = looking up."""
    k = f.kps
    eyes = (k[0] + k[1]) / 2
    mouth = (k[3] + k[4]) / 2
    eye_d = max(1e-6, float(np.linalg.norm(k[1] - k[0])))
    face_h = max(1e-6, float(mouth[1] - eyes[1]))
    yaw = float((k[2][0] - eyes[0]) / eye_d)
    pitch = float((k[2][1] - eyes[1]) / face_h)
    return yaw, pitch


def median(xs):
    return float(np.median(xs)) if xs else 0.0


def moved(challenge: str, dyaw: float, dpitch: float) -> bool:
    if challenge == "front":
        return True
    if challenge == "right":
        return dyaw <= -YAW_T
    if challenge == "left":
        return dyaw >= YAW_T
    if challenge == "up":
        return dpitch <= -PITCH_T
    return False


def fail(reason: str, stats: str = ""):
    return {"live": False, "score": None, "reason": reason, "best": [], "stats": stats or None}


@app.post("/liveness")
async def liveness(frame: List[UploadFile] = File(...), meta: str = Form(...), document: Optional[UploadFile] = File(None)):
    try:
        m = json.loads(meta)
        steps = [int(x) for x in m["steps"]]
        challenge = [str(x) for x in m["challenge"]]
    except Exception:
        return fail("invalid request")
    if len(steps) != len(frame) or not challenge or challenge[0] != "front":
        return fail("invalid request")

    infos = []
    for up, st in zip(frame, steps):
        img = decode(await up.read())
        faces = engine.get(img) if img is not None else []
        if not faces or st < 0 or st >= len(challenge):
            infos.append(None)
            continue
        faces.sort(key=area, reverse=True)
        f = faces[0]
        yaw, pitch = pose(f)
        infos.append({
            "step": st, "emb": f.normed_embedding, "yaw": yaw, "pitch": pitch,
            "det": float(f.det_score), "area": area(f),
            "multi": len(faces) > 1 and area(faces[1]) > 0.4 * area(f),
        })

    valid = [(i, x) for i, x in enumerate(infos) if x is not None]
    front = [(i, x) for i, x in valid if x["step"] == 0]
    if len(front) < MIN_FRONT_FRAMES:
        return fail("face not found looking at the camera")
    if sum(1 for _, x in valid if x["multi"]) > 0.2 * len(valid):
        return fail("more than one face in the picture")

    base_yaw = median([x["yaw"] for _, x in front])
    base_pitch = median([x["pitch"] for _, x in front])

    ref = np.mean([x["emb"] for _, x in front], axis=0)
    ref = ref / (np.linalg.norm(ref) or 1.0)
    same = sum(1 for _, x in valid if cos(ref, x["emb"]) >= IDENTITY_MIN)
    if same < 0.9 * len(valid):
        return fail("the face changed during the check")

    best = []
    parts = []
    for step, c in enumerate(challenge):
        group = [(i, x) for i, x in valid if x["step"] == step]
        ok_frames = [(i, x) for i, x in group if moved(c, x["yaw"] - base_yaw, x["pitch"] - base_pitch)]
        dy = [x["yaw"] - base_yaw for _, x in group]
        dp = [x["pitch"] - base_pitch for _, x in group]
        parts.append(
            f"{c}: {len(ok_frames)}/{len(group)} yaw {min(dy, default=0):+.2f}..{max(dy, default=0):+.2f} "
            f"pitch {min(dp, default=0):+.2f}..{max(dp, default=0):+.2f}"
        )
        need = MIN_FRONT_FRAMES if c == "front" else MIN_MOVE_FRAMES
        if len(ok_frames) < need:
            return fail("movement not recognized: " + c, " | ".join(parts))
        best.append(max(ok_frames, key=lambda t: (t[1]["det"], t[1]["area"]))[0])

    score = None
    if document is not None:
        doc_img = decode(await document.read())
        doc_face = best_face(doc_img) if doc_img is not None else None
        if doc_face is None:
            return fail("no face found on the document", " | ".join(parts))
        top = sorted(front, key=lambda t: t[1]["det"], reverse=True)[:5]
        score = round(float(np.mean([max(0.0, cos(doc_face.normed_embedding, x["emb"])) for _, x in top])), 4)

    return {"live": True, "score": score, "reason": None, "best": best, "stats": " | ".join(parts)}
