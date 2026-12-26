"""CM Sign face service: live selfie check and face matching for identity verification.

Runs next to the app with no internet access, so ID and face images never leave the server.
Reasons returned to the app are short and carry no personal data; they go to the audit log.
"""

import json
import os
import re
import unicodedata
from typing import List, Optional

import cv2
import numpy as np
import pytesseract
from fastapi import FastAPI, File, Form, UploadFile
from insightface.app import FaceAnalysis
from rapidfuzz import fuzz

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
# On an ID the portrait is a small part of the picture; a face taller than this share of the image is a selfie.
DOC_MAX_FACE_HEIGHT = float(os.environ.get("DOC_MAX_FACE_HEIGHT", "0.33"))
DOC_MIN_EVIDENCE = int(os.environ.get("DOC_MIN_EVIDENCE", "2"))
FUZZY_MIN = 85

# Printed on Brazilian IDs (RG, CIN, CNH) and passports, written without accents as compared after normalizing.
DOC_KEYWORDS = [
    "REPUBLICA FEDERATIVA DO BRASIL",
    "CARTEIRA NACIONAL DE HABILITACAO",
    "CARTEIRA DE IDENTIDADE",
    "REGISTRO GERAL",
    "DEPARTAMENTO NACIONAL DE TRANSITO",
    "SECRETARIA DE SEGURANCA PUBLICA",
    "INSTITUTO DE IDENTIFICACAO",
    "VALIDA EM TODO O TERRITORIO NACIONAL",
    "DATA DE NASCIMENTO",
    "DATA DE EXPEDICAO",
    "FILIACAO",
    "NATURALIDADE",
    "VALIDADE",
    "ORGAO EMISSOR",
    "DOC IDENTIDADE",
    "PRIMEIRA HABILITACAO",
    "ASSINATURA DO TITULAR",
    "ASSINATURA DO PORTADOR",
    "PASSAPORTE",
    "PASSPORT",
]
NAME_STOPWORDS = {"DE", "DA", "DO", "DAS", "DOS", "E"}
CPF_RE = re.compile(r"\b\d{3}[ .]?\d{3}[ .]?\d{3}[ -]?\d{2}\b")
DATE_RE = re.compile(r"\b\d{2}[/.-]\d{2}[/.-]\d{4}\b")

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


def rotations(img):
    yield img
    yield cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
    yield cv2.rotate(img, cv2.ROTATE_90_COUNTERCLOCKWISE)
    yield cv2.rotate(img, cv2.ROTATE_180)


def document_face(img):
    """Face on an ID photo, trying the four orientations (a card shot in portrait is sideways).
    Returns the face and the image turned upright, or (None, img)."""
    for turned in rotations(img):
        face = best_face(turned)
        if face is not None:
            return face, turned
    return None, img


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii").upper()
    return re.sub(r"[^A-Z0-9/.\- ]+", " ", re.sub(r"\s+", " ", text)).strip()


def ocr(img) -> str:
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    scale = 1800 / max(gray.shape[:2])
    if scale > 1:
        gray = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    try:
        return normalize(pytesseract.image_to_string(gray, lang="por", config="--psm 11", timeout=20))
    except Exception:
        return ""


def keyword_hits(text: str) -> List[str]:
    # partial_ratio matches the shorter string inside the longer one, so a text shorter than the keyword
    # (OCR noise) would match any keyword that contains it.
    return [k for k in DOC_KEYWORDS if len(text) >= len(k) and fuzz.partial_ratio(k, text) >= FUZZY_MIN]


def name_matches(name: str, text: str) -> Optional[bool]:
    """True when most words of the recipient's name are printed on the document (OCR tolerant)."""
    parts = [p for p in normalize(name).split() if len(p) >= 3 and p not in NAME_STOPWORDS]
    if not parts:
        return None
    words = text.split()
    found = sum(1 for p in parts if any(fuzz.ratio(p, w) >= FUZZY_MIN for w in words))
    return found >= max(1, round(0.6 * len(parts)))


def read_document_text(img) -> str:
    """OCR in the upright orientation first; other orientations only when nothing printed on an ID was found."""
    best = ""
    for turned in rotations(img):
        text = ocr(turned)
        if keyword_hits(text):
            return text
        if len(text) > len(best):
            best = text
    return best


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
    doc_face, _ = document_face(doc_img)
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
        doc_face = document_face(doc_img)[0] if doc_img is not None else None
        if doc_face is None:
            return fail("no face found on the document", " | ".join(parts))
        top = sorted(front, key=lambda t: t[1]["det"], reverse=True)[:5]
        score = round(float(np.mean([max(0.0, cos(doc_face.normed_embedding, x["emb"])) for _, x in top])), 4)

    return {"live": True, "score": score, "reason": None, "best": best, "stats": " | ".join(parts)}


@app.post("/document")
async def document_check(front: UploadFile = File(...), back: Optional[UploadFile] = File(None), name: str = Form("")):
    """Decides whether the photos show an ID document: a small portrait plus text printed on IDs.
    A selfie used as the document fails on the face size; a random paper fails on the face or the text."""
    front_img = decode(await front.read())
    back_img = decode(await back.read()) if back is not None else None
    if front_img is None:
        return {"document": False, "reason": "unreadable document image", "nameMatch": None, "evidence": []}

    face, upright = document_face(front_img)
    side = "front"
    if face is None and back_img is not None:
        face, upright = document_face(back_img)
        side = "back"
    if face is None:
        return {"document": False, "reason": "no photo found on the document", "nameMatch": None, "evidence": []}

    face_height = float(face.bbox[3] - face.bbox[1]) / upright.shape[0]
    if face_height > DOC_MAX_FACE_HEIGHT:
        return {
            "document": False,
            "reason": f"looks like a selfie, not a document (face {face_height:.2f})",
            "nameMatch": None,
            "evidence": [],
        }

    texts = [ocr(upright)]
    if not keyword_hits(texts[0]):
        texts = [read_document_text(front_img if side == "front" else back_img)]
    other = back_img if side == "front" else front_img
    if other is not None:
        texts.append(read_document_text(other))
    text = " ".join(texts)

    evidence = keyword_hits(text)
    if CPF_RE.search(text):
        evidence.append("CPF_NUMBER")
    if DATE_RE.search(text):
        evidence.append("DATE")
    name_match = name_matches(name, text) if name else None
    if name_match:
        evidence.append("NAME")

    keywords = [e for e in evidence if e not in ("CPF_NUMBER", "DATE", "NAME")]
    ok = len(keywords) >= 1 and len(evidence) >= DOC_MIN_EVIDENCE
    return {
        "document": ok,
        "reason": None if ok else "no ID document text found",
        "nameMatch": name_match,
        "evidence": evidence,
    }
