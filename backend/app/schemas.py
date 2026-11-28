from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field


class TranscriptionUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=180)
    transcript: str | None = None


class TranscriptionOut(BaseModel):
    id: str
    title: str
    transcript: str
    language: str
    duration: float
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)
