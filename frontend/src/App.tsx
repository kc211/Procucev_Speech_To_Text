
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AudioLines, Check, ChevronRight, Clock3, Copy, FileAudio2,
  FileText, Languages, Mic, Pencil, Search, Sparkles, Trash2, Waves, X,
} from 'lucide-react'
import {
  deleteTranscription,
  getTranscriptions,
  updateTranscription,
  WS_URL,
} from './api'
import type { Transcription } from './types'

type SocketMessage = {
  type: string
  text?: string
  language?: string
  duration?: number
  id?: string
  message?: string
  provider?: string
}

function formatDate(value: string) {
  return new Date(value).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function formatDuration(seconds: number) {
  const mins = Math.floor(seconds / 60).toString().padStart(2, '0')
  const secs = Math.floor(seconds % 60).toString().padStart(2, '0')
  return `${mins}:${secs}`
}

// Convert browser microphone audio to mono PCM16 at 16 kHz.
function resampleTo16k(input: Float32Array, inputRate: number): Int16Array {
  const ratio = inputRate / 16000
  const outputLength = Math.floor(input.length / ratio)
  const output = new Int16Array(outputLength)

  for (let i = 0; i < outputLength; i++) {
    const start = Math.floor(i * ratio)
    const end = Math.min(Math.floor((i + 1) * ratio), input.length)

    let sum = 0
    let count = 0

    for (let j = start; j < end; j++) {
      sum += input[j]
      count++
    }

    const sample = count ? sum / count : 0
    const clamped = Math.max(-1, Math.min(1, sample))

    output[i] = clamped < 0
      ? clamped * 32768
      : clamped * 32767
  }

  return output
}

export default function App() {
  const [items, setItems] = useState<Transcription[]>([])
  const [page, setPage] = useState<'studio' | 'transcriptions'>('studio')
  const [selected, setSelected] = useState<Transcription | null>(null)
  const [search, setSearch] = useState('')
  const [liveText, setLiveText] = useState('')
  const [language, setLanguage] = useState('Listening for language')
  const [status, setStatus] = useState<'idle' | 'connecting' | 'recording' | 'saving'>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState('')
  const [editMode, setEditMode] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editText, setEditText] = useState('')

  const socketRef = useRef<WebSocket | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const silentGainRef = useRef<GainNode | null>(null)
  const pendingSamplesRef = useRef<number[]>([])
  const timerRef = useRef<number | null>(null)
  const statusRef = useRef(status)

  useEffect(() => {
    statusRef.current = status
  }, [status])

  const loadItems = async () => {
    try {
      setItems(await getTranscriptions(search))
    } catch {
      setError('Unable to connect to the API. Make sure the backend and database are running.')
    }
  }

  useEffect(() => {
    void loadItems()
  }, [search])

  const cleanupAudio = async () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }

    if (processorRef.current) {
      processorRef.current.onaudioprocess = null
      processorRef.current.disconnect()
      processorRef.current = null
    }

    sourceRef.current?.disconnect()
    sourceRef.current = null

    silentGainRef.current?.disconnect()
    silentGainRef.current = null

    if (audioContextRef.current) {
      const context = audioContextRef.current
      audioContextRef.current = null

      if (context.state !== 'closed') {
        await context.close()
      }
    }

    streamRef.current?.getTracks().forEach(track => track.stop())
    streamRef.current = null
  }

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current)

      processorRef.current?.disconnect()
      sourceRef.current?.disconnect()
      silentGainRef.current?.disconnect()

      if (audioContextRef.current?.state !== 'closed') {
        void audioContextRef.current?.close()
      }

      streamRef.current?.getTracks().forEach(track => track.stop())
      socketRef.current?.close()
    }
  }, [])

  const startRecording = async () => {
    setError('')
    setLiveText('')
    setElapsed(0)
    setLanguage('Detecting Hindi / English…')
    setStatus('connecting')
    pendingSamplesRef.current = []

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })

      streamRef.current = stream

      const socket = new WebSocket(WS_URL)
      socket.binaryType = 'arraybuffer'
      socketRef.current = socket

      socket.onopen = async () => {
        try {
          const audioContext = new AudioContext()
          audioContextRef.current = audioContext

          await audioContext.resume()

          const source = audioContext.createMediaStreamSource(stream)
          sourceRef.current = source

          // Captures microphone audio in small browser audio buffers.
          const processor = audioContext.createScriptProcessor(4096, 1, 1)
          processorRef.current = processor

          const silentGain = audioContext.createGain()
          silentGain.gain.value = 0
          silentGainRef.current = silentGain

          processor.onaudioprocess = event => {
            if (socket.readyState !== WebSocket.OPEN) return

            const input = event.inputBuffer.getChannelData(0)
            const pcm = resampleTo16k(input, audioContext.sampleRate)

            for (let i = 0; i < pcm.length; i++) {
              pendingSamplesRef.current.push(pcm[i])
            }

            // 1,600 samples = 100 ms of 16 kHz mono PCM16.
            // Sarvam recommends small frames for realtime streaming.
            while (pendingSamplesRef.current.length >= 1600) {
              const samples = pendingSamplesRef.current.splice(0, 1600)
              const chunk = new Int16Array(samples)
              socket.send(chunk.buffer)
            }
          }

          source.connect(processor)
          processor.connect(silentGain)
          silentGain.connect(audioContext.destination)

          setStatus('recording')

          timerRef.current = window.setInterval(() => {
            setElapsed(value => value + 1)
          }, 1000)

        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not start audio capture.')
          setStatus('idle')
          await cleanupAudio()
          socket.close()
        }
      }

      socket.onmessage = event => {
        const message = JSON.parse(event.data) as SocketMessage

        if (message.type === 'ready') {
          setLanguage('Sarvam AI · Auto-detect')
        }

        if (message.type === 'partial' || message.type === 'final') {
          setLiveText(message.text || '')
          setLanguage(message.language || 'Auto-detected')
        }

        if (message.type === 'complete') {
          setLiveText(message.text || '')
          setLanguage(message.language || 'Auto-detected')
          setStatus('idle')

          socket.close()
          socketRef.current = null

          void loadItems()
          setSelected(null)
        }

        if (message.type === 'error') {
          setError(message.message || 'Transcription failed.')
          setStatus('idle')

          socket.close()
          socketRef.current = null
          void cleanupAudio()
        }
      }

      socket.onerror = () => {
        setError('WebSocket connection failed. Check the backend and Sarvam API configuration.')
        setStatus('idle')
        void cleanupAudio()
      }

      socket.onclose = () => {
        if (statusRef.current === 'recording' || statusRef.current === 'saving') {
          setStatus('idle')
          void cleanupAudio()
        }
      }

    } catch (err) {
      setStatus('idle')
      setError(err instanceof Error ? err.message : 'Could not access microphone.')
      await cleanupAudio()
    }
  }

  const stopRecording = async () => {
    if (statusRef.current !== 'recording') return

    setStatus('saving')

    if (timerRef.current) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }

    const socket = socketRef.current

    // Stop capturing before sending the final audio frames.
    if (processorRef.current) {
      processorRef.current.onaudioprocess = null
    }

    await cleanupAudio()

    if (socket?.readyState === WebSocket.OPEN) {
      // Send any samples left over from the last 100 ms frame.
      const remaining = pendingSamplesRef.current

      if (remaining.length > 0) {
        const finalChunk = new Int16Array(remaining)
        socket.send(finalChunk.buffer)
      }

      pendingSamplesRef.current = []

      // Keep the browser socket open until the backend sends "complete".
      socket.send(JSON.stringify({ action: 'stop' }))
    } else {
      setError('Connection closed before the recording could be finalized.')
      setStatus('idle')
    }
  }

  const openItem = (item: Transcription) => {
    setSelected(item)
    setEditMode(false)
  }

  const beginEdit = () => {
    if (!selected) return

    setEditTitle(selected.title)
    setEditText(selected.transcript)
    setEditMode(true)
  }

  const saveEdit = async () => {
    if (!selected) return

    try {
      const updated = await updateTranscription(selected.id, {
        title: editTitle,
        transcript: editText,
      })

      setSelected(updated)
      setEditMode(false)
      await loadItems()
    } catch {
      setError('Could not save your changes.')
    }
  }

  const removeItem = async (item: Transcription) => {
    if (!window.confirm(`Delete “${item.title}”? This cannot be undone.`)) return

    try {
      await deleteTranscription(item.id)

      if (selected?.id === item.id) setSelected(null)

      await loadItems()
    } catch {
      setError('Could not delete this transcription.')
    }
  }

  const copyText = async (text: string) => {
    await navigator.clipboard.writeText(text)
  }

  const greeting = useMemo(() => {
    const hour = new Date().getHours()
    return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  }, [])

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><AudioLines size={21} /></div>
          <span>vocalis<span className="brand-dot">.</span></span>
        </div>

        <div className="workspace-label">MENU</div>
        <button
          className={`nav-item ${page === 'studio' ? 'active' : ''}`}
          onClick={() => { setPage('studio'); setSearch(''); setSelected(null); setEditMode(false) }}
        >
          <Waves size={17} /> Studio
        </button>
        <button
          className={`nav-item ${page === 'transcriptions' ? 'active' : ''}`}
          onClick={() => {
            setPage('transcriptions')
            setSearch('')
            setSelected(null)
            setEditMode(false)
          }}
        >
          <FileText size={17} /> Transcriptions
        </button>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb">Vocalis <ChevronRight size={14} /> <strong>{page === 'studio' ? 'Studio' : 'Transcriptions'}</strong></div>
          <div className="topbar-right">
            <span className="system-status"><i /> System ready</span>
          </div>
        </header>

        <div className="page-wrap">
          {page === 'studio' && <section className="welcome-row">
            <div>
              <div className="eyebrow"><Sparkles size={13} /> YOUR VOICE, IN EVERY WORD</div>
              <h1>{greeting}, ready to capture?</h1>
              <p>Turn your conversations into clear, searchable text — in real time.</p>
            </div>
            <div className="date-chip">
              <Clock3 size={15} />
              {new Date().toLocaleDateString([], {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
              })}
            </div>
          </section>}

          {error && (
            <div className="error-banner">
              <span>{error}</span>
              <button onClick={() => setError('')}><X size={16} /></button>
            </div>
          )}

          {page === 'studio' && <section className="studio-grid">
            <div className="record-card">
              <div className="card-topline">
                <div className="section-kicker"><span className="live-dot" /> LIVE STUDIO</div>
                <span className="secure-label"><span /> Audio stays yours</span>
              </div>

              <div className="record-center">
                <div className={`mic-orbit ${status === 'recording' ? 'is-recording' : ''}`}>
                  <div className="mic-core"><Mic size={29} strokeWidth={1.8} /></div>
                  <span className="orbit orbit-one" />
                  <span className="orbit orbit-two" />
                </div>

                <h2>
                  {status === 'recording' ? 'I’m listening…' :
                    status === 'saving' ? 'Finalizing your words…' :
                      status === 'connecting' ? 'Connecting to Sarvam…' :
                        'Start a conversation'}
                </h2>

                <p>
                  {status === 'recording'
                    ? 'Speak naturally. Your words will appear below.'
                    : 'Tap the microphone and speak in the language that feels natural.'}
                </p>

                <div className="timer">
                  {formatDuration(elapsed)} <span>·</span> {
                    status === 'recording' ? 'Recording' :
                      status === 'saving' ? 'Finalizing' : 'Ready when you are'
                  }
                </div>

                {status === 'recording' || status === 'saving' ? (
                  <button
                    className="record-button stop-button"
                    onClick={stopRecording}
                    disabled={status === 'saving'}
                  >
                    <span className="stop-square" />
                    {status === 'saving' ? 'Saving…' : 'Stop recording'}
                  </button>
                ) : (
                  <button
                    className="record-button"
                    onClick={startRecording}
                    disabled={status === 'connecting'}
                  >
                    <Mic size={17} />
                    {status === 'connecting' ? 'Connecting…' : 'Start recording'}
                  </button>
                )}

                <div className="language-hint">
                  <Languages size={14} /> Hindi · English · Code-mixed output
                </div>
              </div>

              <div className="record-footer">
                <span><span className="footer-check"><Check size={11} /></span> No audio stored permanently</span>
                <span>Powered by Sarvam Saaras v4</span>
              </div>
            </div>

            <div className="transcript-card">
              <div className="transcript-header">
                <div>
                  <div className="section-kicker">LIVE TRANSCRIPTION</div>
                  <h3>Your transcript</h3>
                </div>
                <span className={`status-chip ${status === 'recording' ? 'active-chip' : ''}`}>
                  <i /> {status === 'recording' ? 'Live' : 'Preview'}
                </span>
              </div>

              <div className="transcript-meta">
                <span><Languages size={14} /> {language}</span>
                <span><Clock3 size={14} /> {formatDuration(elapsed)}</span>
              </div>

              <div className="transcript-body">
                {liveText ? (
                  <p className="transcript-text">
                    {liveText}<span className="cursor-blink" />
                  </p>
                ) : (
                  <div className="empty-transcript">
                    <div className="empty-wave"><AudioLines size={24} /></div>
                    <strong>Your words will show up here</strong>
                    <p>Start recording to see your speech<br />turn into text, as you speak.</p>
                  </div>
                )}
              </div>

              <div className="transcript-actions">
                <span>{liveText ? `${liveText.trim().split(/\s+/).length} words` : 'Waiting for audio'}</span>
                <button
                  className="text-action"
                  disabled={!liveText}
                  onClick={() => void copyText(liveText)}
                >
                  <Copy size={14} /> Copy text
                </button>
              </div>
            </div>
          </section>}

          <section className={`history-section ${page === 'transcriptions' ? 'all-transcriptions-page' : 'studio-recent-section'}`} id="history">
            <div className="history-heading">
              <div>
                <div className="section-kicker">{page === 'studio' ? 'YOUR LIBRARY' : 'YOUR HISTORY'}</div>
                <h2>{page === 'studio' ? 'Recent transcriptions' : 'All transcriptions'} <span>{page === 'studio' ? Math.min(items.length, 3) : items.length}</span></h2>
                <p>{page === 'studio' ? 'Your 3 most recent recordings.' : 'Search, review and manage your saved recordings.'}</p>
              </div>

              <div className="history-tools">
                {page === 'transcriptions' && <>
                  <div className="search-box">
                    <Search size={16} />
                    <input
                      value={search}
                      onChange={event => setSearch(event.target.value)}
                      placeholder="Search transcripts…"
                    />
                  </div>
                  <button className="refresh-button refresh-text-button" onClick={() => void loadItems()} title="Refresh">
                    Refresh
                  </button>
                </>}
                {page === 'studio' && items.length > 3 && (
                  <button className="view-all-button" onClick={() => setPage('transcriptions')}>View all <ChevronRight size={14} /></button>
                )}
              </div>
            </div>

            <div className="history-list">
              {items.length === 0 ? (
                <div className="history-empty">
                  <div className="empty-file"><FileAudio2 size={22} /></div>
                  <strong>No transcriptions yet</strong>
                  <p>Your saved recordings will appear here.</p>
                </div>
              ) : (page === 'studio' ? items.slice(0, 3) : items).map(item => (
                <div
                  className={`history-row ${selected?.id === item.id ? 'selected-row' : ''}`}
                  key={item.id}
                >
                  <button className="history-main" onClick={() => openItem(item)}>
                    <div className="file-icon"><FileText size={18} /></div>
                    <div className="history-copy">
                      <strong>{item.title}</strong>
                      <span>
                        {item.transcript.slice(0, 100) || 'No transcript'}
                        {item.transcript.length > 100 ? '…' : ''}
                      </span>
                    </div>
                    <div className="history-date">{formatDate(item.created_at)}</div>
                    <div className="history-duration">{formatDuration(item.duration)}</div>
                  </button>

                  <button
                    className="icon-button"
                    title="Edit"
                    onClick={() => {
                      openItem(item)
                      setEditTitle(item.title)
                      setEditText(item.transcript)
                      setEditMode(true)
                    }}
                  >
                    <Pencil size={15} />
                  </button>

                  <button
                    className="icon-button delete-button"
                    title="Delete"
                    onClick={() => void removeItem(item)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {page === 'transcriptions' && selected && (
            <div className="detail-panel">
              <div className="detail-head">
                <div>
                  <div className="section-kicker">TRANSCRIPTION DETAILS</div>
                  <h3>{editMode ? 'Edit transcription' : selected.title}</h3>
                </div>
                <button
                  className="icon-button"
                  onClick={() => {
                    setSelected(null)
                    setEditMode(false)
                  }}
                >
                  <X size={18} />
                </button>
              </div>

              {editMode ? (
                <>
                  <input
                    className="edit-title"
                    value={editTitle}
                    onChange={event => setEditTitle(event.target.value)}
                  />
                  <textarea
                    className="edit-transcript"
                    value={editText}
                    onChange={event => setEditText(event.target.value)}
                  />
                  <div className="detail-actions">
                    <button className="secondary-button" onClick={() => setEditMode(false)}>
                      Cancel
                    </button>
                    <button className="primary-small" onClick={() => void saveEdit()}>
                      Save changes
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="detail-meta">
                    {formatDate(selected.created_at)} · {selected.language} · {formatDuration(selected.duration)}
                  </p>
                  <p className="detail-transcript">{selected.transcript}</p>
                  <div className="detail-actions">
                    <button
                      className="secondary-button"
                      onClick={() => void copyText(selected.transcript)}
                    >
                      <Copy size={14} /> Copy
                    </button>
                    <button className="secondary-button" onClick={beginEdit}>
                      <Pencil size={14} /> Edit
                    </button>
                    <button
                      className="secondary-button danger-text"
                      onClick={() => void removeItem(selected)}
                    >
                      <Trash2 size={14} /> Delete
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          <footer className="page-footer">
            <span>Vocalis <span className="brand-dot">·</span> Speech to text</span>
            <span>Made for ideas worth keeping.</span>
          </footer>
        </div>
      </main>
    </div>
  )
}
