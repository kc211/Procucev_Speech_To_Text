from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import desc, or_
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import Transcription
from app.schemas import TranscriptionOut, TranscriptionUpdate

router = APIRouter(prefix="/api/transcriptions", tags=["transcriptions"])


@router.get("", response_model=list[TranscriptionOut])
def list_transcriptions(
    search: str | None = Query(default=None, max_length=120),
    db: Session = Depends(get_db),
):
    query = db.query(Transcription)
    if search:
        term = f"%{search}%"
        query = query.filter(or_(Transcription.title.ilike(term), Transcription.transcript.ilike(term)))
    return query.order_by(desc(Transcription.created_at)).all()


@router.get("/{transcription_id}", response_model=TranscriptionOut)
def get_transcription(transcription_id: str, db: Session = Depends(get_db)):
    item = db.get(Transcription, transcription_id)
    if not item:
        raise HTTPException(status_code=404, detail="Transcription not found")
    return item


@router.put("/{transcription_id}", response_model=TranscriptionOut)
def update_transcription(transcription_id: str, payload: TranscriptionUpdate, db: Session = Depends(get_db)):
    item = db.get(Transcription, transcription_id)
    if not item:
        raise HTTPException(status_code=404, detail="Transcription not found")
    if payload.title is not None:
        item.title = payload.title.strip()
    if payload.transcript is not None:
        item.transcript = payload.transcript
    item.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(item)
    return item


@router.delete("/{transcription_id}")
def delete_transcription(transcription_id: str, db: Session = Depends(get_db)):
    item = db.get(Transcription, transcription_id)
    if not item:
        raise HTTPException(status_code=404, detail="Transcription not found")
    db.delete(item)
    db.commit()
    return {"message": "Transcription deleted"}
