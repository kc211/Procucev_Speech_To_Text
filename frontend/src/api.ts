import type { Transcription } from './types'

export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000'
export const WS_URL = import.meta.env.VITE_WS_URL || 'ws://localhost:8000/ws/transcribe'

export async function getTranscriptions(search = ''): Promise<Transcription[]> {
  const url = new URL(`${API_URL}/api/transcriptions`)
  if (search.trim()) url.searchParams.set('search', search.trim())
  const response = await fetch(url)
  if (!response.ok) throw new Error('Could not load transcription history')
  return response.json()
}

export async function updateTranscription(id: string, payload: { title?: string; transcript?: string }) {
  const response = await fetch(`${API_URL}/api/transcriptions/${id}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  })
  if (!response.ok) throw new Error('Could not update transcription')
  return response.json() as Promise<Transcription>
}

export async function deleteTranscription(id: string) {
  const response = await fetch(`${API_URL}/api/transcriptions/${id}`, { method: 'DELETE' })
  if (!response.ok) throw new Error('Could not delete transcription')
}
