"""Local voice service for the FSDS careers genie. Listens on this computer only.

Run it with the genie virtual environment, from the project folder:
  C:\\Users\\sg200\\genie-venv\\Scripts\\python.exe tools\\genie_voice_service.py

  POST /tts  {"text": "..."}  -> WAV in the reference voice (Chatterbox Turbo, same model as the recorded clips)
  POST /stt  file=<wav>       -> {"text": "..."} in English (needs: pip install faster-whisper)

Settings come from the environment or .env: GENIE_TTS_VOICE_REF, GENIE_LOCAL_VOICE_PORT,
GENIE_STT_WHISPER_MODEL, GENIE_VOICE_DEVICE (auto, cuda or cpu).
Nothing that is said or typed is written to disk or to the console.
"""
import io
import os
import sys
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))

from voice_policy import (  # noqa: E402
    VoicePolicyError,
    ensure_permitted_dialogue,
    verify_reference_setup,
)


def load_env():
    env_file = ROOT / ".env"
    if not env_file.exists():
        return
    for raw in env_file.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if line.startswith("GENIE_") and "=" in line:  # only this service's own settings are read
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_env()
# The models are already in the local cache. Do not go to the internet unless asked to.
os.environ.setdefault("HF_HUB_OFFLINE", "1")

import torch  # noqa: E402
import torchaudio as ta  # noqa: E402
import uvicorn  # noqa: E402
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile  # noqa: E402
from fastapi.responses import JSONResponse, Response  # noqa: E402
from pydantic import BaseModel  # noqa: E402

PORT = int(os.environ.get("GENIE_LOCAL_VOICE_PORT") or 8765)
REF = Path(os.environ.get("GENIE_TTS_VOICE_REF") or "private/voice/_reference.wav")
REF = REF if REF.is_absolute() else ROOT / REF
VOICE_SEED = int(os.environ.get("GENIE_VOICE_SEED") or 42)
WHISPER_MODEL = os.environ.get("GENIE_STT_WHISPER_MODEL") or "medium"
wanted = (os.environ.get("GENIE_VOICE_DEVICE") or "auto").lower()
DEVICE = "cuda" if wanted != "cpu" and torch.cuda.is_available() else "cpu"

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
tts_lock = threading.Lock()
stt_lock = threading.Lock()
state = {"tts": None, "stt": None}


@app.middleware("http")
async def local_only(request: Request, call_next):
    # Refuse a web page that points a made-up host name at this computer, and any browser request.
    host = (request.headers.get("host") or "").split(":")[0]
    if host not in ("127.0.0.1", "localhost") or request.headers.get("origin"):
        return JSONResponse({"error": "local requests only"}, status_code=403)
    return await call_next(request)


class Line(BaseModel):
    text: str


def load_tts():
    from chatterbox.tts_turbo import ChatterboxTurboTTS

    try:
        verify_reference_setup(REF, public_dirs=(ROOT / "site", ROOT / "public"))
    except VoicePolicyError as exc:
        sys.exit(f"Reference voice setup error: {exc}  (set GENIE_TTS_VOICE_REF)")
    model = ChatterboxTurboTTS.from_pretrained(device=DEVICE)
    model.prepare_conditionals(str(REF))
    return model


def sentences(text, limit=220):
    """Long lines are spoken a few sentences at a time, so nothing is cut off."""
    parts, now = [], ""
    for piece in text.replace("? ", "?\n").replace("! ", "!\n").replace(". ", ".\n").split("\n"):
        if now and len(now) + len(piece) > limit:
            parts.append(now)
            now = piece
        else:
            now = f"{now} {piece}".strip()
    return parts + ([now] if now else [])


@app.get("/health")
def health():
    return {"ok": True, "device": DEVICE, "tts": state["tts"] is not None, "policy": "consent-separated"}


@app.post("/tts")
def tts(line: Line):
    text = " ".join(line.text.split())
    if not text or len(text) > 1000:
        raise HTTPException(400, "text must be 1 to 1000 characters")
    try:
        text = ensure_permitted_dialogue(text)
    except VoicePolicyError as exc:
        raise HTTPException(400, str(exc))
    with tts_lock:
        model = state["tts"]
        if model is None:
            raise HTTPException(503, "tts model not loaded")
        wavs = []
        for part in sentences(text):
            torch.manual_seed(VOICE_SEED)
            if torch.cuda.is_available():
                torch.cuda.manual_seed_all(VOICE_SEED)
            wavs.append(model.generate(part, temperature=0.7, top_p=0.95, repetition_penalty=1.2).cpu())
    out = io.BytesIO()
    ta.save(out, torch.cat(wavs, dim=-1), model.sr, format="wav", encoding="PCM_S", bits_per_sample=16)
    return Response(out.getvalue(), media_type="audio/wav")


@app.post("/stt")
def stt(file: UploadFile = File(...), task: str = Form("translate")):
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        raise HTTPException(501, "faster-whisper is not installed")
    data = file.file.read(5_000_000)
    with stt_lock:
        if state["stt"] is None:
            try:
                state["stt"] = WhisperModel(WHISPER_MODEL, device=DEVICE, compute_type="int8_float16" if DEVICE == "cuda" else "int8")
            except Exception:  # not enough graphics memory, or missing CUDA libraries
                state["stt"] = WhisperModel(WHISPER_MODEL, device="cpu", compute_type="int8")
        # Language is detected automatically; "translate" always returns English.
        segments, _ = state["stt"].transcribe(io.BytesIO(data), task="translate" if task != "transcribe" else "transcribe", beam_size=5, vad_filter=True)
        text = " ".join(s.text.strip() for s in segments).strip()
    return {"text": text}


if __name__ == "__main__":
    print(f"Loading the voice on {DEVICE} ...", flush=True)
    state["tts"] = load_tts()
    print(f"Ready on http://127.0.0.1:{PORT}", flush=True)
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning", access_log=False)
