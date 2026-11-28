
from functools import lru_cache
from pathlib import Path
from tempfile import NamedTemporaryFile
import wave

from faster_whisper import WhisperModel
from app.config import settings


@lru_cache(maxsize=1)
def get_model():
    print(f"Loading Whisper model: {settings.whisper_model}")

    return WhisperModel(
        settings.whisper_model,
        device=settings.whisper_device,
        compute_type=settings.whisper_compute_type,
    )


def transcribe_audio(pcm_bytes: bytes):
    if not pcm_bytes:
        return "", "unknown"

    # Incoming audio is mono, 16-bit PCM, 16 kHz.
    with NamedTemporaryFile(suffix=".wav", delete=False) as temp:
        temp_path = Path(temp.name)

    try:
        with wave.open(str(temp_path), "wb") as wav_file:
            wav_file.setnchannels(1)
            wav_file.setsampwidth(2)
            wav_file.setframerate(16000)
            wav_file.writeframes(pcm_bytes)

        segments, info = get_model().transcribe(
            str(temp_path),
            beam_size=1,
            vad_filter=True,
            condition_on_previous_text=False,
        )

        text = " ".join(
            segment.text.strip()
            for segment in segments
        ).strip()

        language = info.language or "unknown"

        print("Transcription result:", text)
        print("Detected language:", language)

        return text, language

    finally:
        temp_path.unlink(missing_ok=True)
