"""Voice safety and consent-separation policy for the FSDS Genie TTS pipeline.

Keeps consent/authorization verification strictly separate from TTS synthesis and
refuses to generate spoken consent or identity-verification statements.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

_CONSENT_VERIFICATION_PATTERNS = (
    re.compile(
        r"\b(?:i|we)\s+(?:hereby\s+)?(?:consent|agree|authorize|authorise|confirm|attest|certify|permit|grant\s+permission)\b"
        r".*\b(?:voice|clone|cloning|synthesi[sz]e|recording|likeness)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:consent|permission|authori[sz]ation)\s+to\s+(?:use|clone|copy|record|synthesi[sz]e|replicate)\s+(?:my|the|this)\s+voice\b",
        re.IGNORECASE,
    ),
    re.compile(r"\bthis\s+is\s+my\s+(?:real\s+|own\s+|actual\s+)?voice\b", re.IGNORECASE),
    re.compile(r"\bmy\s+voice\s+is\s+my\s+password\b", re.IGNORECASE),
    re.compile(
        r"\b(?:verify|verifying|verification|authenticate|authentication|confirm|confirming)\s+"
        r"(?:my|the|speaker|caller)?\s*(?:voice|identity|voiceprint|biometric)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:spoken\s+consent|voice\s+consent|voice\s+verification|identity\s+verification|consent\s+statement|verification\s+phrase)\b",
        re.IGNORECASE,
    ),
)


class VoicePolicyError(ValueError):
    """Raised when text or reference configuration violates Genie voice safety rules."""


def normalize_text(text: str) -> str:
    return " ".join(str(text or "").split()).strip()


def is_consent_or_verification_statement(text: str) -> bool:
    """Return True when text resembles a spoken consent or identity-verification phrase."""
    cleaned = normalize_text(text)
    if not cleaned:
        return False
    return any(pattern.search(cleaned) for pattern in _CONSENT_VERIFICATION_PATTERNS)


def ensure_permitted_dialogue(text: str) -> str:
    """Validate that dialogue text is non-empty and not a consent/verification statement."""
    cleaned = normalize_text(text)
    if not cleaned:
        raise VoicePolicyError("Dialogue text must not be empty.")
    if is_consent_or_verification_statement(cleaned):
        raise VoicePolicyError(
            "Refusing to synthesize consent or identity-verification statements; "
            "consent verification is kept separate from TTS generation."
        )
    return cleaned


def verify_reference_setup(
    ref_path: Path,
    *,
    public_dirs: tuple[Path, ...] = (),
    consent_record_path: Path | None = None,
) -> dict[str, object]:
    """Verify reference audio placement and optional authorization metadata without invoking TTS.

    This function intentionally performs no audio synthesis and never generates
    spoken consent audio.
    """
    resolved_ref = ref_path.resolve()
    if not resolved_ref.exists() or not resolved_ref.is_file():
        raise VoicePolicyError(f"Reference voice file not found: {resolved_ref}")

    for pub in public_dirs:
        resolved_pub = pub.resolve()
        if resolved_ref == resolved_pub or resolved_pub in resolved_ref.parents:
            raise VoicePolicyError(
                f"Reference voice must stay outside public web directories ({resolved_pub}): {resolved_ref}"
            )

    consent_info = None
    if consent_record_path is not None:
        resolved_consent = consent_record_path.resolve()
        if not resolved_consent.exists() or not resolved_consent.is_file():
            raise VoicePolicyError(f"Consent record not found: {resolved_consent}")
        try:
            payload = json.loads(resolved_consent.read_text(encoding="utf-8"))
        except Exception as exc:
            raise VoicePolicyError(f"Invalid consent record JSON: {resolved_consent}") from exc
        if not isinstance(payload, dict) or not payload.get("authorized"):
            raise VoicePolicyError("Consent record must explicitly set authorized=true.")
        consent_info = {
            "path": str(resolved_consent),
            "authorized": True,
            "speaker": str(payload.get("speaker") or ""),
        }

    return {
        "reference": str(resolved_ref),
        "bytes": resolved_ref.stat().st_size,
        "consent_record": consent_info,
    }
