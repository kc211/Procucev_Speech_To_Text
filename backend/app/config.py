from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str = "postgresql+psycopg://postgres:Kranti211%40@localhost:5432/speech_app"
    frontend_origin: str = "http://localhost:5173"
    whisper_model: str = "small"
    whisper_device: str = "cpu"
    whisper_compute_type: str = "int8"
    sarvam_api_key: str = "sk_uczqu0tf_fCDfHAmBWvMC8pZKI1ovbSSt"

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()
