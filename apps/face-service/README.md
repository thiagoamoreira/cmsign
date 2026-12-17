# CM Sign face service

Live selfie and face matching for identity verification (`IDENTITY_SELFIE` and `IDENTITY_FACE_MATCH` access auth). It runs [InsightFace](https://github.com/deepinsight/insightface) (`buffalo_s`) on the CPU, next to the app and without internet access, so ID and face images never leave the server.

## Endpoints

- `GET /health`
- `POST /liveness`: frames of the live selfie (`frame`, repeated), `meta` (`{"steps": [...], "challenge": [...]}`) and, for face match, the ID photo (`document`). Checks that the same face performed the movements the app issued, and returns the similarity with the ID photo.
- `POST /compare`: ID photo (`document`) and selfies (`selfie`, repeated). Face match without liveness.

## Running

The production compose file (`docker/production/compose.yml`) builds and starts it as `face`. Point the app at it:

```
NEXT_PRIVATE_IDENTITY_FACE_SERVICE_URL=http://face:3011
```

Without that variable, `IDENTITY_SELFIE` falls back to plain selfie photos and `IDENTITY_FACE_MATCH` is unavailable.

## Tuning

| Variable | Default | Meaning |
| --- | --- | --- |
| `LIVE_YAW` | `0.18` | Head turn needed for left/right, in eye distances |
| `LIVE_PITCH` | `0.07` | Chin raise needed for up |
| `IDENTITY_MIN` | `0.45` | Similarity every frame must keep with the first ones (same person throughout) |
| `SELFIE_MIN_SIMILARITY` | `0.5` | Similarity between plain selfies in `/compare` |

The app's `NEXT_PRIVATE_IDENTITY_FACE_MATCH_MIN_SCORE` (default `0.35`) decides whether the selfie matches the ID photo.
