// Parte di Iris Dial che gira dentro l'app Zepp del telefono. L'orologio non va su internet: chiede qui,
// e qui si parla con Hermes attraverso il tunnel Cloudflare (service token + chiave di Hermes).
// Le chiavi stanno nelle impostazioni dell'app Zepp (settingsStorage) e non vengono mai mandate all'orologio.
import { BaseSideService, settingsLib } from '@zeppos/zml/base-side'
import { createHermes } from './hermes'
import { createSpeech } from './speech'
import { BUILD } from '../shared/build'

const VOICE_MAX = 256 * 1024
const VOICE_B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
let voiceUpload = null
let latestVoiceId = 0

function decodeVoiceChunk(value) {
  if (typeof value !== 'string' || !value.length || value.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new Error('Chunk: invalid encoding')
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  const out = new Uint8Array(value.length / 4 * 3 - padding)
  let at = 0
  for (let i = 0; i < value.length; i += 4) {
    const a = VOICE_B64.indexOf(value[i]), b = VOICE_B64.indexOf(value[i + 1])
    const c = value[i + 2] === '=' ? 0 : VOICE_B64.indexOf(value[i + 2])
    const d = value[i + 3] === '=' ? 0 : VOICE_B64.indexOf(value[i + 3])
    if (a < 0 || b < 0 || c < 0 || d < 0 || (i + 4 < value.length && (value[i + 2] === '=' || value[i + 3] === '='))) throw new Error('Chunk: invalid encoding')
    out[at++] = (a << 2) | (b >> 4)
    if (at < out.length) out[at++] = ((b & 15) << 4) | (c >> 2)
    if (at < out.length) out[at++] = ((c & 3) << 6) | d
  }
  return out
}

function inspectVoice(bytes) {
  let at = 0, frames = 0
  while (at < bytes.length) {
    if (bytes.length - at < 8) return { exact: false, error: 'Recording format: incomplete frame header' }
    const length = ((bytes[at] * 0x1000000) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3]) >>> 0
    if (!length) return { exact: false, error: 'Recording format: empty frame' }
    const end = at + 8 + length
    if (end > bytes.length) return { exact: false, error: 'Recording format: incomplete frame data' }
    at = end
    frames++
  }
  return { exact: frames > 0 && at === bytes.length, frames }
}

const get = (k) => { try { return settingsLib.getItem(k) } catch (e) { return '' } }
const set = (k, v) => { try { settingsLib.setItem(k, v) } catch (e) {} }

AppSideService(
  BaseSideService({
    // creato al primo uso: onSettingsChange può arrivare prima di onInit quando il servizio parte per le impostazioni
    h() {
      if (!this.hermes) this.hermes = createHermes({ fetch: (o) => this.fetch(o), get, set })
      return this.hermes
    },

    speechClient() {
      if (!this.speech) this.speech = createSpeech({ fetch: (o) => this.fetch(o), get })
      return this.speech
    },

    onRequest(req, res) {
      const fail = (e) => (e && e.message) || String(e)
      const p = req.params || {}
      // mentre Iris lavora, l'orologio riceve lo stato (pensa / strumento) per animare gli occhi
      const stato = (st) => this.call({ method: 'stato', params: st })
      const errore = (e) => res(null, { error: fail(e), lento: !!(e && e.lento) })
      if (req.method === 'voice_start') {
        const total = p.total
        if (!Number.isInteger(p.id) || p.id < 1 || !Number.isInteger(total) || total <= 0) return res(null, { error: 'Recording: empty or invalid file' })
        if (total > VOICE_MAX) return res(null, { error: 'Recording too long' })
        if (p.id <= latestVoiceId) return res(null, { error: 'Sending: stale recording' })
        latestVoiceId = p.id
        voiceUpload = { id: p.id, total, offset: 0, bytes: new Uint8Array(total), complete: false }
        return res(null, { ok: true })
      } else if (req.method === 'voice_chunk') {
        if (!voiceUpload || p.id !== voiceUpload.id) return res(null, { error: 'Sending: no active recording' })
        if (p.total !== voiceUpload.total) { voiceUpload = null; return res(null, { error: 'Sending: recording size changed' }) }
        if (!Number.isInteger(p.offset) || p.offset !== voiceUpload.offset) {
          voiceUpload = null
          return res(null, { error: 'Sending: chunks arrived out of order' })
        }
        let chunk
        try { chunk = decodeVoiceChunk(p.chunk) } catch (e) { voiceUpload = null; return res(null, { error: 'Sending: invalid chunk' }) }
        if (!chunk.length || p.offset + chunk.length > voiceUpload.total) {
          voiceUpload = null
          return res(null, { error: 'Sending: invalid chunk size' })
        }
        voiceUpload.bytes.set(chunk, p.offset)
        voiceUpload.offset += chunk.length
        if (voiceUpload.offset < voiceUpload.total) return res(null, { ok: true, offset: voiceUpload.offset })
        const check = inspectVoice(voiceUpload.bytes)
        if (!check.exact) {
          voiceUpload = null
          return res(null, { error: check.error || 'Recording format: frame check failed' })
        }
        voiceUpload.complete = true
        return res(null, { ok: true })
      } else if (req.method === 'voice_transcribe') {
        if (!voiceUpload || p.id !== voiceUpload.id || !voiceUpload.complete) return res(null, { error: 'Sending: recording is incomplete' })
        const recording = voiceUpload
        voiceUpload = null
        this.speechClient().transcribe(recording.bytes).then(
          (text) => res(null, { text }),
          (e) => res(null, { error: fail(e) || 'Speech service did not answer' }),
        )
      } else if (req.method === 'voice_cancel') {
        if (voiceUpload && p.id === voiceUpload.id) voiceUpload = null
        return res(null, { ok: true })
      } else if (req.method === 'ask') {
        this.h().chiedi(String(p.text || ''), stato).then((r) => res(null, r), errore)
      } else if (req.method === 'wait') {
        this.h().aspettaAncora(stato).then((r) => res(null, r), errore)
      } else if (req.method === 'sessions') {
        this.h().sessioni(10).then((l) => res(null, { list: l }), (e) => res(null, { error: fail(e) }))
      } else if (req.method === 'current') {
        this.h().corrente().then((c) => res(null, c), () => res(null, { title: '' }))
      } else if (req.method === 'speech_ready') {
        const missing = this.speechClient().missing()
        res(null, { ready: !missing, missing, build: BUILD })
      } else if (req.method === 'use') {
        this.h().usa(p.id); res(null, { ok: true })
      } else if (req.method === 'pin') {
        res(null, { pinned: this.h().fissa(p.id, p.title) })
      } else if (req.method === 'new') {
        this.h().nuova(); res(null, { ok: true })
      } else if (req.method === 'test') {
        this.h().prova().then((r) => res(null, r), (e) => res(null, { ok: false, error: fail(e) }))
      } else res('unknown method')
    },

    // pulsante «Prova» nelle impostazioni dell'app Zepp
    onSettingsChange({ key }) {
      if (key !== 'test_run') return
      set('test_result', 'Testing…')
      this.h().prova().then(
        (r) => set('test_result', '✓ ' + r.message),
        (e) => set('test_result', '✗ ' + ((e && e.message) || String(e))),
      )
    },
  }),
)
