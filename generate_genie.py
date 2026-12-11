"""Make every FSDS Genie line as an MP3 in your reference voice. Runs locally.

Files needed:
  genie-interview-script.md                 (same folder)
  private/voice/_reference.wav              the reference voice, kept outside site/
                                            (change with GENIE_TTS_VOICE_REF; --voice file.mp3 replaces it)

Lines tagged (live-only) in the script contain a name or role and are spoken live by
tools/genie_voice_service.py, so no static MP3 file is made for them.

Consent and identity-verification statements are strictly rejected and never synthesized;
authorization checks remain separate from TTS generation.

Examples:
  python generate_genie.py --only G01 C01          # quick test
  python generate_genie.py                         # all missing lines into site/genie-audio
  python generate_genie.py --only G07 --overwrite  # redo a bad take
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "tools"))

from voice_policy import (  # noqa: E402
    VoicePolicyError,
    ensure_permitted_dialogue,
    verify_reference_setup,
)

LINE = re.compile(r"^[-*]\s+\*\*([A-Z0-9-]+)\*\*\s+(?:\([a-z-]+\)\s+)?(.+)$")
DEFAULT_SEED = 42


def reference_path():
    """GENIE_TTS_VOICE_REF from the environment or .env, else private/voice/_reference.wav."""
    value = os.environ.get("GENIE_TTS_VOICE_REF", "")
    env_file = ROOT / ".env"
    if not value and env_file.exists():
        for raw in env_file.read_text(encoding="utf-8-sig").splitlines():
            if raw.startswith("GENIE_TTS_VOICE_REF="):
                value = raw.split("=", 1)[1].strip().strip('"').strip("'")
    path = Path(value or "private/voice/_reference.wav")
    return path if path.is_absolute() else ROOT / path


def read_script(path):
    lines = {}
    for raw in path.read_text(encoding="utf-8").splitlines():
        m = LINE.match(raw.strip())
        if m and "(live-only)" not in raw:
            line_id = m.group(1)
            text = ensure_permitted_dialogue(m.group(2))
            lines[line_id] = text
    return lines


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *map(str, args)], check=True)


def write_lines_manifest(out_dir: Path, lines: dict[str, str], merge_existing: bool = False):
    manifest = out_dir / "lines.json"
    merged = {}
    if merge_existing and manifest.exists():
        try:
            existing = json.loads(manifest.read_text(encoding="utf-8"))
            if isinstance(existing, dict):
                merged.update(existing)
        except Exception:
            pass
    merged.update(lines)
    tmp = out_dir / "lines.json.tmp"
    tmp.write_text(json.dumps(merged, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(manifest)


def set_seed(torch_mod, seed: int):
    torch_mod.manual_seed(seed)
    if torch_mod.cuda.is_available():
        torch_mod.cuda.manual_seed_all(seed)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--script", default="genie-interview-script.md")
    p.add_argument("--voice", help="a new reference recording (default: the private reference)")
    p.add_argument("--out", default="site/genie-audio")
    p.add_argument("--only", nargs="*", help="line ids, e.g. G01 DATA-T")
    p.add_argument("--overwrite", action="store_true")
    p.add_argument("--cpu", action="store_true")
    p.add_argument("--seed", type=int, default=DEFAULT_SEED)
    p.add_argument("--consent-record", help="optional JSON authorization metadata file (checked separately, never synthesized)")
    p.add_argument("--verify-only", action="store_true", help="validate script policy and reference setup without generating audio")
    p.add_argument("--online", action="store_true", help="allow Hugging Face network calls if weights are not cached")
    p.add_argument("--list", action="store_true", help="only show the lines found")
    a = p.parse_args()

    script_path = Path(a.script)
    if not script_path.is_absolute() and not script_path.exists():
        script_path = ROOT / a.script

    try:
        lines = read_script(script_path)
    except VoicePolicyError as exc:
        sys.exit(f"Voice policy error: {exc}")

    if not lines:
        sys.exit("No lines found in the script file.")
    if a.list:
        for key, text in lines.items():
            print(key, text)
        print(len(lines), "lines")
        return

    if a.only:
        missing = [k for k in a.only if k not in lines]
        if missing:
            sys.exit(f"Unknown ids: {missing}")
        lines = {k: lines[k] for k in a.only}

    ref = reference_path()
    voice = Path(a.voice) if a.voice else ref
    if not voice.is_absolute() and not voice.exists():
        voice = ROOT / voice

    consent_path = Path(a.consent_record) if a.consent_record else None
    try:
        verify_reference_setup(
            voice,
            public_dirs=(ROOT / "site", ROOT / "public"),
            consent_record_path=consent_path,
        )
    except VoicePolicyError as exc:
        sys.exit(f"Reference setup error: {exc}")

    if a.verify_only:
        print(f"Verified {len(lines)} permitted dialogue lines and reference {voice}")
        return

    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg not found. Run: winget install Gyan.FFmpeg  then reopen the terminal.")

    if not a.online:
        os.environ.setdefault("HF_HUB_OFFLINE", "1")

    import torch
    import torchaudio as ta
    from chatterbox.tts_turbo import ChatterboxTurboTTS

    device = "cpu" if a.cpu or not torch.cuda.is_available() else "cuda"
    print("Running on", device)

    out = Path(a.out)
    if not out.is_absolute():
        out = ROOT / out
    out.mkdir(parents=True, exist_ok=True)

    # A new recording is stored as a clean mono copy (first 30 seconds) in the private folder, never in --out or site/.
    if voice.resolve() != ref.resolve():
        ref.parent.mkdir(parents=True, exist_ok=True)
        ffmpeg("-i", voice, "-t", "30", "-ac", "1", "-ar", "24000", ref)

    model = ChatterboxTurboTTS.from_pretrained(device=device)
    model.prepare_conditionals(str(ref))

    failed = []
    for i, (key, text) in enumerate(lines.items(), 1):
        mp3 = out / f"{key}.mp3"
        if mp3.exists() and not a.overwrite:
            continue
        print(f"[{i}/{len(lines)}] {key}")
        try:
            set_seed(torch, a.seed)
            wav = model.generate(text, temperature=0.7, top_p=0.95, repetition_penalty=1.2)
            tmp = out / f"{key}.wav"
            ta.save(str(tmp), wav.cpu(), model.sr)
            ffmpeg("-i", tmp, "-ac", "1", "-ar", "24000", "-b:a", "128k", mp3)
            tmp.unlink()
        except torch.cuda.OutOfMemoryError:
            sys.exit("GPU ran out of memory. Run the same command again with --cpu")
        except Exception as e:
            print("  failed:", e)
            failed.append(key)

    write_lines_manifest(out, lines, merge_existing=bool(a.only))
    print("Done. Files are in", out.resolve())
    if failed:
        print("Retry these with --only:", " ".join(failed))


if __name__ == "__main__":
    main()
