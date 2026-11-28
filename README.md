# Procucev Speech-to-Text

A full-stack, real-time speech-to-text application with live partial and final transcription, Hindi/English support, transcription history, and CRUD operations.

## Tech Stack

- **Frontend:** React, TypeScript, Vite, CSS
- **Backend:** Python, FastAPI, WebSockets, SQLAlchemy
- **Database:** PostgreSQL (Neon)
- **Speech Recognition:** Sarvam AI Realtime Speech-to-Text
- **Deployment:** Vercel (Frontend), Render (Backend), Neon (Database)

## Features

- Real-time speech transcription with live partial results and final transcripts.
- Hindi and English language support with automatic language detection.
- Studio page with the three most recent transcriptions.
- Dedicated transcription history page.
- Create, retrieve, update, and delete saved transcriptions.
- Persistent PostgreSQL storage.
- WebSocket-based audio streaming.

## Local Setup

### Prerequisites
- Python 3.10+
- Node.js 18+
- Sarvam AI API key
- PostgreSQL database (local or hosted)

### 1. Backend Setup

```bash
cd backend

python -m venv .venv

# Windows
.venv\Scripts\activate

# macOS/Linux
source .venv/bin/activate

pip install -r requirements.txt
```

Create a `.env` file inside the backend directory:

```env
DATABASE_URL=your_postgresql_connection_string
SARVAM_API_KEY=your_sarvam_api_key
FRONTEND_ORIGIN=http://localhost:5173
```

Start the backend:

```bash
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

- API: http://localhost:8000
- API Documentation: http://localhost:8000/docs
- Health Check: http://localhost:8000/health

### 2. Frontend Setup

Open another terminal:

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173.

## Deployment

The application is deployed using the following services:

| Component | Platform |
|---|---|
| Frontend | [Vercel](https://procucev-frontend.vercel.app/) |
| Backend | [Render](https://procucev-backend-nlr4.onrender.com) |
| Database | [Neon PostgreSQL](https://neon.tech/) |

### Production Environment Variables

**Render (Backend):**
- `DATABASE_URL` – Neon PostgreSQL connection string
- `SARVAM_API_KEY` – Sarvam AI API key
- `FRONTEND_ORIGIN` – `http://localhost:5173,https://procucev-frontend.vercel.app`

**Vercel (Frontend):**
- `VITE_API_URL` – `https://procucev-backend-nlr4.onrender.com`
- `VITE_WS_URL` – `wss://procucev-backend-nlr4.onrender.com/ws/transcribe`

CORS is configured to allow both the local development frontend and the deployed Vercel frontend.

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/transcriptions` | List all transcriptions |
| GET | `/api/transcriptions/{id}` | Retrieve a transcription |
| PUT | `/api/transcriptions/{id}` | Update a transcription |
| DELETE | `/api/transcriptions/{id}` | Delete a transcription |
| WebSocket | `/ws/transcribe` | Stream audio and receive live transcript updates |

## Notes

- Microphone access requires `localhost` or HTTPS.
- The Sarvam API key is stored securely on the backend and is never exposed to the frontend.
- Neon provides persistent PostgreSQL storage.
- WebSocket connections use secure `wss://` in production.
- Render's free instance may take some time to wake up after inactivity.