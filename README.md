# Procucev Speech-to-Text

A full-stack speech transcription application with incremental Hindi/English transcription, a saved-transcription dashboard, and CRUD operations.

## Stack
- Frontend: React, TypeScript, Vite, CSS
- Backend: FastAPI, WebSockets, SQLAlchemy
- Database: PostgreSQL
- Speech recognition: Faster-Whisper (self-hosted, open-source)

## Prerequisites
- Python 3.10+
- Node.js 18+
- Docker Desktop (recommended for PostgreSQL)
- FFmpeg installed and available on PATH (required by Faster-Whisper/CTranslate2 audio decoding)

## 1. Start PostgreSQL
From the project root:

```bash
docker compose up -d db
```

The local database is `speech_app`, user `speech_user`, password `speech_password`, port `5432`.

## 2. Start the backend
```bash
cd backend
python -m venv .venv
# Windows:
.venv\Scripts\activate
# macOS/Linux:
source .venv/bin/activate

pip install -r requirements.txt
copy .env.example .env   # Windows PowerShell: Copy-Item .env.example .env
# macOS/Linux: cp .env.example .env
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

The first transcription request downloads the configured Whisper model. Default model is `small`; set `WHISPER_MODEL=base` for faster CPU testing or `medium` for better accuracy with more resources.

Backend health: http://localhost:8000/health  
API docs: http://localhost:8000/docs

## 3. Start the frontend
In another terminal:

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173.

## How live transcription works
The browser captures microphone audio in short MediaRecorder chunks and sends them over a WebSocket. The backend appends those chunks to the current recording and periodically transcribes the accumulated audio with Faster-Whisper. Each update replaces the live preview, so interim words are not duplicated. On stop, the backend runs a final transcription and saves the completed session to PostgreSQL.

This is incremental chunk-based transcription, not word-level streaming from the acoustic model. Latency depends on chunk interval, model size, CPU/GPU, and network. For best results, use Chrome/Edge and speak in short natural phrases.

## API
- `GET /api/transcriptions` — list saved sessions
- `GET /api/transcriptions/{id}` — get one session
- `PUT /api/transcriptions/{id}` — update title/transcript
- `DELETE /api/transcriptions/{id}` — delete a session
- `WS /ws/transcribe` — stream audio chunks and receive transcript updates

## Notes
- No authentication is included in this assignment starter.
- Microphone access requires `localhost` or HTTPS in deployed environments.
- Set `DATABASE_URL` in the backend environment for a hosted PostgreSQL database.
- For production, use a persistent database, configure CORS to your frontend domain, and deploy the backend on a machine with sufficient RAM/CPU (or GPU). A free serverless instance may not have enough resources for Whisper.
