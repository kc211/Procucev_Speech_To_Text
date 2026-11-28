
import asyncio
import base64
import json
import os
from datetime import datetime
from urllib.parse import urlencode

import websockets
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.database import Base, SessionLocal, engine
from app.models import Transcription
from app.routes import router


Base.metadata.create_all(bind=engine)

app = FastAPI(
    title="Procucev Speech-to-Text API",
    version="2.0.0",
)

origins = [
    origin.strip()
    for origin in settings.frontend_origin.split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router)


SARVAM_REALTIME_URL = "wss://api.sarvam.ai/speech-to-text-realtime/ws"


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "speech-to-text",
        "provider": "sarvam",
        "model": "saaras:v4",
    }


def build_sarvam_url():
    params = {
        "language_code": "auto",
        "model": "saaras:v4",
        "stream_type": "fast",
        "mode": "codemix",
        "endpointing": "vad",
        "encoding": "linear16",
        "sample_rate": "16000",
        "silence_duration_ms": "800",
        "prefix_padding_ms": "300",
        "min_speech_duration_ms": "250",
    }

    return f"{SARVAM_REALTIME_URL}?{urlencode(params)}"


def save_transcription(text, language, duration):
    db = SessionLocal()

    try:
        record = Transcription(
            title=f"Recording {datetime.now().strftime('%d %b %Y, %I:%M %p')}",
            transcript=text,
            language=language or "unknown",
            duration=round(duration, 2),
        )

        db.add(record)
        db.commit()
        db.refresh(record)

        return record.id

    except Exception:
        db.rollback()
        raise

    finally:
        db.close()


@app.websocket("/ws/transcribe")
async def transcribe_socket(websocket: WebSocket):
    await websocket.accept()

    api_key = settings.sarvam_api_key

    if not api_key:
        await websocket.send_json({
            "type": "error",
            "message": "SARVAM_API_KEY is missing in backend/.env",
        })
        await websocket.close()
        return

    finalized_segments = []
    current_partial = ""
    detected_language = "unknown"
    total_audio_bytes = 0

    try:
        headers = {
            "api-subscription-key": api_key,
        }

        async with websockets.connect(
            build_sarvam_url(),
            additional_headers=headers,
            ping_interval=20,
            ping_timeout=20,
            max_size=2**22,
        ) as sarvam_socket:

            await websocket.send_json({
                "type": "ready",
                "provider": "Sarvam AI",
                "model": "saaras:v4",
            })

            async def browser_to_sarvam():
                nonlocal total_audio_bytes

                while True:
                    message = await websocket.receive()

                    if message["type"] == "websocket.disconnect":
                        return "disconnected"

                    audio_data = message.get("bytes")

                    if audio_data:
                        total_audio_bytes += len(audio_data)

                        encoded_audio = base64.b64encode(
                            audio_data
                        ).decode("utf-8")

                        await sarvam_socket.send(json.dumps({
                            "event": "audio_input",
                            "audio": encoded_audio,
                        }))

                    elif message.get("text"):
                        try:
                            command = json.loads(message["text"])
                        except json.JSONDecodeError:
                            continue

                        if command.get("action") == "stop":
                            # Ask Sarvam to finish processing buffered audio.
                            await sarvam_socket.send(json.dumps({
                                "event": "end",
                            }))

                            return "stop"

            async def sarvam_to_browser():
                nonlocal current_partial
                nonlocal detected_language

                async for raw_message in sarvam_socket:
                    try:
                        payload = json.loads(raw_message)
                    except json.JSONDecodeError:
                        continue

                    event_type = (
                        payload.get("event")
                        or payload.get("type")
                        or ""
                    )

                    data = payload.get("data")
                    if not isinstance(data, dict):
                        data = payload

                    if event_type == "transcript.partial":
                        current_partial = (
                            data.get("text")
                            or data.get("transcript")
                            or ""
                        )

                        detected_language = (
                            data.get("language")
                            or detected_language
                        )

                        complete_preview = " ".join(
                            finalized_segments + [current_partial]
                        ).strip()

                        await websocket.send_json({
                            "type": "partial",
                            "text": complete_preview,
                            "language": detected_language,
                        })

                    elif event_type == "transcript.final":
                        final_text = (
                            data.get("text")
                            or data.get("transcript")
                            or ""
                        ).strip()

                        if final_text:
                            finalized_segments.append(final_text)

                        current_partial = ""

                        detected_language = (
                            data.get("language")
                            or detected_language
                        )

                        await websocket.send_json({
                            "type": "final",
                            "text": " ".join(finalized_segments),
                            "language": detected_language,
                        })

                    elif event_type == "error":
                        error_message = data.get(
                            "message",
                            "Sarvam transcription error",
                        )

                        await websocket.send_json({
                            "type": "error",
                            "message": error_message,
                        })

                        if data.get("is_fatal", False):
                            return "fatal"

                    elif event_type == "session.end":
                        return "ended"

                return "closed"

            sender_task = asyncio.create_task(browser_to_sarvam())
            receiver_task = asyncio.create_task(sarvam_to_browser())

            done, pending = await asyncio.wait(
                [sender_task, receiver_task],
                return_when=asyncio.FIRST_COMPLETED,
            )

            sender_result = None

            if sender_task in done:
                try:
                    sender_result = sender_task.result()
                except WebSocketDisconnect:
                    sender_result = "disconnected"

            if receiver_task in done:
                try:
                    receiver_result = receiver_task.result()
                except Exception:
                    receiver_result = "closed"
            else:
                receiver_result = None

            if sender_result == "stop":
                # Wait for Sarvam to send final transcript events.
                try:
                    receiver_result = await asyncio.wait_for(
                        receiver_task,
                        timeout=20,
                    )
                except asyncio.TimeoutError:
                    receiver_task.cancel()
                    receiver_result = "timeout"

            elif sender_result == "disconnected":
                receiver_task.cancel()

            elif receiver_result is not None:
                sender_task.cancel()

            for task in pending:
                if not task.done():
                    task.cancel()

            await asyncio.gather(
                sender_task,
                receiver_task,
                return_exceptions=True,
            )

            # A disconnected browser should not create an incomplete record.
            if sender_result != "stop":
                return

            # Include the last partial only if Sarvam did not finalize it.
            if current_partial.strip():
                final_words = " ".join(finalized_segments).strip()

                if current_partial.strip() != final_words:
                    finalized_segments.append(current_partial.strip())

            final_transcript = " ".join(
                segment.strip()
                for segment in finalized_segments
                if segment.strip()
            ).strip()

            duration = total_audio_bytes / (16000 * 2)

            saved_id = None

            if final_transcript:
                saved_id = await asyncio.to_thread(
                    save_transcription,
                    final_transcript,
                    detected_language,
                    duration,
                )

            await websocket.send_json({
                "type": "complete",
                "text": final_transcript,
                "language": detected_language,
                "duration": round(duration, 2),
                "id": saved_id,
            })

    except WebSocketDisconnect:
        print("Browser disconnected from transcription session.")

    except websockets.exceptions.InvalidStatus as exc:
        print("Sarvam connection rejected:", exc)

        try:
            await websocket.send_json({
                "type": "error",
                "message": "Sarvam rejected the connection. Check your API key, account access and quota.",
            })
        except Exception:
            pass

    except Exception as exc:
        print("Transcription WebSocket error:", repr(exc))

        try:
            await websocket.send_json({
                "type": "error",
                "message": str(exc),
            })
        except Exception:
            pass

    finally:
        try:
            await websocket.close()
        except Exception:
            pass
