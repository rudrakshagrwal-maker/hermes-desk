import { invoke } from '@tauri-apps/api/core'

import { preview, rest, str, type Data, type Machine } from './engine'

export type VoiceChoice = { engine: 'hermes' | 'local'; endpoint: string }

export function voiceChoice(): VoiceChoice {
  try {
    const value = JSON.parse(localStorage.getItem('desk.voice') || '{}') as VoiceChoice
    return { engine: value.engine === 'local' ? 'local' : 'hermes', endpoint: value.endpoint || '' }
  } catch { return { engine: 'hermes', endpoint: '' } }
}

export function saveVoice(choice: VoiceChoice) {
  if (choice.engine === 'local') {
    const url = new URL(choice.endpoint)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password || url.search || url.hash) {
      throw new Error('Use an HTTP endpoint on 127.0.0.1 with a port.')
    }
  }
  localStorage.setItem('desk.voice', JSON.stringify(choice))
}

type SpeechEngine = (dataUrl: string, mimeType: string, machine: Machine, profile: string) => Promise<Data>

function speechEngine(choice: VoiceChoice): SpeechEngine {
  if (choice.engine === 'local') return (dataUrl, mimeType) =>
    invoke('transcribe_local', { endpoint: choice.endpoint, dataUrl, mimeType })
  return (dataUrl, mimeType, machine, profile) =>
    rest(machine, '/api/audio/transcribe', profile, 'POST', { data_url: dataUrl, mime_type: mimeType })
}

export async function recordVoice(machine: Machine, profile: string) {
  if (preview) return async () => 'Example transcript'
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  try {
    const recorder = new MediaRecorder(stream)
    const chunks: Blob[] = []
    recorder.addEventListener('dataavailable', event => { if (event.data.size) chunks.push(event.data) })
    const recording = new Promise<Blob>((resolve, reject) => {
      recorder.addEventListener('stop', () => {
        stream.getTracks().forEach(track => track.stop())
        resolve(new Blob(chunks, { type: recorder.mimeType }))
      }, { once: true })
      recorder.addEventListener('error', () => {
        stream.getTracks().forEach(track => track.stop())
        reject(new Error('Could not record audio.'))
      }, { once: true })
    })
    recorder.start()
    const stop = () => { if (recorder.state !== 'inactive') recorder.stop() }
    const limit = window.setTimeout(stop, 60_000)
    return async (cancel = false) => {
      window.clearTimeout(limit)
      stop()
      const blob = await recording
      if (cancel) return ''
      if (!blob.size) throw new Error('No audio recorded.')
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = reject
        reader.readAsDataURL(blob)
      })
      const result = await speechEngine(voiceChoice())(dataUrl, blob.type, machine, profile)
      return str(result.text) || str(result.transcript)
    }
  } catch (error) {
    stream.getTracks().forEach(track => track.stop())
    throw error
  }
}
