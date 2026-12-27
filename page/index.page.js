// Pagina principale: gli occhi e, sotto, tre tasti:
//   Chiedi a Iris        → chat nuova, con voce o tastiera
//   chat fissata         → la conversazione fissata dalla cronologia, per riprenderla al volo
//   tondo a destra       → la cronologia delle conversazioni (icona orologio con freccia)
// Dopo la domanda si passa alla pagina dell'attesa (page/attesa), a tutto schermo.
// Per continuare la chat appena fatta si usa "Continue" in fondo alla risposta.
import * as hmUI from '@zos/ui'
import { px } from '@zos/utils'
import { push } from '@zos/router'
import { setWakeUpRelaunch, setPageBrightTime, resetPageBrightTime, pauseDropWristScreenOff, resetDropWristScreenOff } from '@zos/display'
import { requestPermission } from '@zos/app'
import { codec, create, id } from '@zos/media'
import { readFileSync, rmSync, statSync } from '@zos/fs'
import { BasePage } from '@zeppos/zml/base-page'
import { creaOcchi } from './occhi'
import { BUILD } from '../shared/build'

const C = px(240)
const VOICE_FILE = 'iris-voice-question.opus'
const VOICE_CHUNK = 2400
const VOICE_SCREEN = 300000
const VOICE_REQUEST_TIMEOUT = 90000
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function voiceBase64(bytes, start, end) {
  let out = ''
  for (let i = start; i < end; i += 3) {
    const a = bytes[i], hasB = i + 1 < end, hasC = i + 2 < end
    const b = hasB ? bytes[i + 1] : 0, c = hasC ? bytes[i + 2] : 0
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] +
      (hasB ? B64[((b & 15) << 2) | (c >> 6)] : '=') +
      (hasC ? B64[c & 63] : '=')
  }
  return out
}

const dati = () => { try { return getApp()._options.globalData } catch (e) { return {} } }

Page(
  BasePage({
    state: {
      occhi: null, testo: null, titolo: null, busy: false, destroyed: false,
      askButton: null, typeButton: null, pin: null, apri: false, askNow: false,
      inputRun: 0, voiceRun: 0, voiceActive: false, voiceStage: '', voiceRecorder: null,
      voiceTimer: null, voiceStartTimer: null, voiceStopTimer: null, voicePollTimer: null, voiceErrorTimer: null,
      voiceStarted: false, voiceStopped: false, voiceStopReturned: false, voiceWaiting: false,
      voiceStableSize: 0, voiceStableChecks: 0, voiceWaitStartAt: 0,
    },

    onInit(params) {
      this.state.apri = params === 'tastiera'
      // The watch can reopen this page later with the same params: only a fresh card tap may start the microphone.
      const tap = /^ask:(\d+)$/.exec(String(params || ''))
      this.state.askNow = !!tap && Math.abs(Date.now() - Number(tap[1])) < 10000
    },

    build() {
      setWakeUpRelaunch({ relaunch: true })
      this.state.occhi = creaOcchi({ cx: C, cy: px(150), scala: 0.95 })
      this.state.testo = hmUI.createWidget(hmUI.widget.TEXT, {
        x: px(60), y: px(214), w: px(360), h: px(58),
        text: '', text_size: px(21), color: 0x8e95ad,
        align_h: hmUI.align.CENTER_H, align_v: hmUI.align.CENTER_V, text_style: hmUI.text_style.WRAP,
      })
      this.state.askButton = hmUI.createWidget(hmUI.widget.BUTTON, {
        x: px(120), y: px(282), w: px(240), h: px(70), radius: px(35),
        normal_color: 0x7cc4ff, press_color: 0x5aa6e6, color: 0x04121f, text_size: px(28),
        text: 'Ask Iris', click_func: () => {
          if (this.state.voiceActive) {
            if (this.state.voiceStarted && this.state.voiceStage === 'recording') this.stopVoiceRecording(this.state.voiceRun)
          } else this.nuovaChat()
        },
      })
      this.state.fissa = hmUI.createWidget(hmUI.widget.BUTTON, {
        x: px(108), y: px(368), w: px(196), h: px(58), radius: px(29),
        normal_color: 0x13202c, press_color: 0x1b3550, color: 0x9fd2ff, text_size: px(21),
        text: 'Pinned chat', click_func: () => this.tastoFissato(),
      })
      hmUI.createWidget(hmUI.widget.BUTTON, {
        x: px(314), y: px(368), w: px(58), h: px(58),
        normal_src: 'image/cronologia.png', press_src: 'image/cronologia-premuto.png',
        click_func: () => !this.state.busy && push({ url: 'page/sessioni.page' }),
      })
      this.state.typeButton = hmUI.createWidget(hmUI.widget.BUTTON, {
        x: px(180), y: px(432), w: px(120), h: px(36), radius: px(18),
        normal_color: 0x141824, press_color: 0x1f2433, color: 0xaab0c4, text_size: px(17),
        text: 'Type', click_func: () => this.state.voiceActive ? this.finishVoice('Canceled', this.state.voiceRun, false, 0x8e95ad) : this.tastiera(true),
      })
      this.aggiornaTitolo()
      this.showVoiceStatus()
      if (this.state.askNow) setTimeout(() => this.nuovaChat(), 300)
      else if (this.state.apri) setTimeout(() => this.openCurrentInput(), 300)
    },

    onResume() {
      const g = dati()
      this.aggiornaTitolo()
      this.showVoiceStatus()
      if (g.nuovaChat) { g.nuovaChat = false; this.nuovaChat() }
      else if (g.continua) { g.continua = false; setTimeout(() => this.openCurrentInput(), 300) }
    },

    aggiornaTitolo() {
      this.request({ method: 'current' }, { timeout: 20000 })
        .then((c) => {
          if (this.state.destroyed || !this.state.fissa) return
          this.state.pin = (c && c.pinned) || null
          const t = this.state.pin ? this.state.pin.title : 'Pinned chat'
          this.state.fissa.setProperty(hmUI.prop.MORE, { text: t.length > 15 ? t.slice(0, 14) + '…' : t })
        })
        .catch(() => {})
    },

    showVoiceStatus() {
      const show = (phone, t, colore) => {
        if (this.state.destroyed || this.state.voiceActive || this.state.voiceErrorTimer) return
        this.scrivi('Build ' + BUILD + ' · phone ' + phone + '\n' + t, colore)
      }
      this.request({ method: 'speech_ready' }, { timeout: 10000 })
        .then((r) => {
          const phone = (r && r.build) || 'old'
          if (r && r.ready === true) show(phone, 'Voice on', 0x5eead4)
          else show(phone, r && r.missing ? 'Voice off: no speech ' + r.missing : 'Voice off', 0xf59e0b)
        })
        .catch(() => show('?', 'Phone did not answer', 0xf87171))
    },

    async nuovaChat() {
      if (this.state.busy || this.state.destroyed) return
      const run = ++this.state.inputRun
      this.state.busy = true
      this.keepVoiceScreen()
      try { await this.request({ method: 'new' }) } catch (e) {}
      if (run !== this.state.inputRun || this.state.destroyed) return
      this.state.busy = false
      this.openCurrentInput()
    },

    async tastoFissato() {
      if (this.state.busy || this.state.destroyed) return
      const p = this.state.pin
      if (!p) {
        this.scrivi('No pinned chat: choose one from History', 0xf87171)
        setTimeout(() => !this.state.busy && !this.state.destroyed && this.scrivi(''), 3500)
        return
      }
      const run = ++this.state.inputRun
      this.state.busy = true
      this.keepVoiceScreen()
      try { await this.request({ method: 'use', params: { id: p.id } }) } catch (e) {}
      if (run !== this.state.inputRun || this.state.destroyed) return
      this.state.busy = false
      this.openCurrentInput()
    },

    async openCurrentInput() {
      if (this.state.busy || this.state.destroyed) return
      const run = ++this.state.inputRun
      this.state.busy = true
      this.keepVoiceScreen()
      try {
        const speech = await this.request({ method: 'speech_ready' }, { timeout: 10000 })
        if (run !== this.state.inputRun || this.state.destroyed) return
        this.state.busy = false
        if (speech && speech.ready === true) return this.startVoiceRecording()
      } catch (e) {
        if (run !== this.state.inputRun || this.state.destroyed) return
        this.state.busy = false
      }
      this.resetVoiceScreen()
      this.tastiera()
    },

    scrivi(t, colore = 0x8e95ad) {
      if (this.state.testo) this.state.testo.setProperty(hmUI.prop.MORE, { text: String(t).slice(0, 70), color: colore })
    },

    tastiera(soloCaratteri = false) {
      if (this.state.busy || this.state.destroyed) return
      this.clearVoiceErrorTimer()
      const tastiera = hmUI.inputType && typeof hmUI.createKeyboard === 'function'
      if (!tastiera) return this.scrivi('System keyboard unavailable on this watch', 0xf87171)
      const { VOICE, CHAR } = hmUI.inputType
      const tipo = soloCaratteri ? CHAR : (VOICE !== undefined ? VOICE : CHAR)
      if (tipo === undefined) return this.scrivi('System keyboard unavailable on this watch', 0xf87171)
      hmUI.createKeyboard({
        inputType: tipo,
        text: '',
        onComplete: (_, r) => {
          hmUI.deleteKeyboard()
          if (this.state.destroyed) return
          const text = (r && r.data || '').trim()
          if (text) push({ url: 'page/attesa.page', params: JSON.stringify({ text }) })
        },
        onCancel: () => hmUI.deleteKeyboard(),
      })
    },

    keepVoiceScreen() {
      try { setPageBrightTime({ brightTime: VOICE_SCREEN }) } catch (e) {}
      try { pauseDropWristScreenOff({ duration: VOICE_SCREEN }) } catch (e) {}
    },

    resetVoiceScreen() {
      try { resetPageBrightTime() } catch (e) {}
      try { resetDropWristScreenOff() } catch (e) {}
    },

    clearVoiceErrorTimer() {
      clearTimeout(this.state.voiceErrorTimer)
      this.state.voiceErrorTimer = null
    },

    setVoiceType(text) {
      if (this.state.typeButton) this.state.typeButton.setProperty(hmUI.prop.MORE, { text })
    },

    startVoiceRecording() {
      if (this.state.busy || this.state.destroyed) return
      this.clearVoiceErrorTimer()
      const globalData = dati()
      const run = Math.max(Date.now() * 1000, (Number(globalData.voiceRun) || 0) + 1, this.state.voiceRun + 1)
      globalData.voiceRun = run
      this.state.voiceRun = run
      this.state.busy = true
      this.state.voiceActive = true
      this.state.voiceStage = 'permission'
      this.state.voiceStarted = false
      this.state.voiceStopped = false
      this.state.voiceStopReturned = false
      this.state.voiceWaiting = false
      this.setVoiceType('Cancel')
      this.scrivi('Allow microphone...')
      this.keepVoiceScreen()
      try { rmSync({ path: VOICE_FILE }) } catch (e) {}
      try {
        const result = requestPermission({
          permissions: ['device:os.mic'],
          callback: (r) => {
            if (!this.isVoiceCurrent(run) || this.state.voiceStage !== 'permission') return
            if (!r || r[0] !== 2) return this.finishVoice('Microphone: permission denied', run)
            this.prepareVoiceRecorder(run)
          },
        })
        if (result === 1 || result === 2) this.prepareVoiceRecorder(run)
      } catch (e) { this.finishVoice('Microphone: permission request failed', run) }
    },

    isVoiceCurrent(run) {
      return !this.state.destroyed && this.state.voiceActive && this.state.voiceRun === run
    },

    prepareVoiceRecorder(run) {
      if (!this.isVoiceCurrent(run) || this.state.voiceStage !== 'permission') return
      let recorder = this.state.voiceRecorder
      try {
        if (!recorder) {
          recorder = create(id.RECORDER)
          if (!recorder) return this.finishVoice('Recording: no recorder', run)
          this.state.voiceRecorder = recorder
          recorder.addEventListener(recorder.event.START, (ok) => {
            const currentRun = this.state.voiceRun
            if (this.state.voiceRecorder !== recorder || !this.isVoiceCurrent(currentRun) || this.state.voiceStage !== 'recording' || this.state.voiceStarted) return
            if (ok === false) {
              this.state.voiceRecorder = null
              this.state.voiceStopped = true
              return this.finishVoice('Recording: microphone did not start', currentRun)
            }
            this.state.voiceStarted = true
            this.scrivi('Speak now...')
            if (this.state.askButton) this.state.askButton.setProperty(hmUI.prop.MORE, { text: 'Send' })
            clearTimeout(this.state.voiceStartTimer)
            this.state.voiceStartTimer = null
            this.state.voiceTimer = setTimeout(() => this.stopVoiceRecording(currentRun), 30000)
          })
          recorder.addEventListener(recorder.event.STOP, () => {
            const currentRun = this.state.voiceRun
            if (this.state.voiceRecorder !== recorder || !this.isVoiceCurrent(currentRun) || this.state.voiceStage !== 'stopping' || !this.state.voiceStopReturned) return
            this.waitForVoiceFile(currentRun)
          })
        }
        this.state.voiceStarted = false
        this.state.voiceStopped = false
        this.state.voiceStopReturned = false
        this.state.voiceWaiting = false
        this.state.voiceStage = 'preparing'
        recorder.setFormat(codec.OPUS, { target_file: 'data://' + VOICE_FILE })
        this.state.voiceStage = 'recording'
        this.state.voiceStartTimer = setTimeout(() => {
          if (this.isVoiceCurrent(run) && !this.state.voiceStarted) this.finishVoice('Recording: start timed out', run)
        }, 15000)
        try { recorder.start() } catch (e) {
          this.state.voiceRecorder = null
          this.state.voiceStopped = true
          this.finishVoice('Recording: start failed', run)
        }
      } catch (e) { this.finishVoice('Recording: could not prepare microphone', run) }
    },

    stopVoiceRecording(run) {
      if (!this.isVoiceCurrent(run) || this.state.voiceStage !== 'recording' || !this.state.voiceStarted) return
      this.state.voiceStage = 'stopping'
      clearTimeout(this.state.voiceTimer)
      clearTimeout(this.state.voiceStartTimer)
      this.state.voiceTimer = this.state.voiceStartTimer = null
      this.scrivi('Sending...')
      try {
        this.state.voiceRecorder.stop()
        this.state.voiceStopped = true
        this.state.voiceStopReturned = true
        this.state.voiceStableSize = this.voiceFileSize()
        this.state.voiceStableChecks = 0
        this.state.voiceWaitStartAt = Date.now()
        this.state.voiceStopTimer = setTimeout(() => this.waitForVoiceFile(run), 1500)
      } catch (e) { this.finishVoice('Recording: stop failed', run) }
    },

    voiceFileSize() {
      try {
        const stat = statSync({ path: VOICE_FILE })
        return stat && Number.isFinite(stat.size) ? stat.size : 0
      } catch (e) { return 0 }
    },

    waitForVoiceFile(run) {
      if (!this.isVoiceCurrent(run) || this.state.voiceStage !== 'stopping' || !this.state.voiceStopReturned || this.state.voiceWaiting) return
      this.state.voiceWaiting = true
      clearTimeout(this.state.voiceStopTimer)
      this.state.voiceStopTimer = null
      this.state.voicePollTimer = setTimeout(() => this.pollVoiceFile(run), 200)
    },

    pollVoiceFile(run) {
      if (!this.isVoiceCurrent(run) || this.state.voiceStage !== 'stopping' || !this.state.voiceWaiting) return
      const size = this.voiceFileSize()
      if (size === this.state.voiceStableSize) this.state.voiceStableChecks++
      else { this.state.voiceStableSize = size; this.state.voiceStableChecks = 0 }
      if (size > 0 && this.state.voiceStableChecks >= 4) return this.finishVoiceRecording(run)
      if (Date.now() - this.state.voiceWaitStartAt >= 5000) return this.finishVoiceRecording(run)
      this.state.voicePollTimer = setTimeout(() => this.pollVoiceFile(run), 200)
    },

    finishVoiceRecording(run) {
      if (!this.isVoiceCurrent(run) || this.state.voiceStage !== 'stopping' || !this.state.voiceWaiting) return
      this.state.voiceStage = 'sending'
      clearTimeout(this.state.voiceTimer)
      clearTimeout(this.state.voiceStartTimer)
      clearTimeout(this.state.voiceStopTimer)
      clearTimeout(this.state.voicePollTimer)
      this.state.voiceTimer = this.state.voiceStartTimer = this.state.voiceStopTimer = this.state.voicePollTimer = null
      this.state.voiceWaiting = false
      let file
      try { file = readFileSync({ path: VOICE_FILE }) } catch (e) { return this.finishVoice('File: could not read recording', run) }
      if (!file) return this.finishVoice('File: could not read recording', run)
      const bytes = new Uint8Array(file)
      if (!bytes.length) return this.finishVoice('File: recording is empty', run)
      this.scrivi('Sending...')
      this.sendVoiceRecording(bytes, run)
    },

    async sendVoiceRecording(bytes, run) {
      let step = 'Sending'
      try {
        const total = bytes.length
        let result = await this.request({ method: 'voice_start', params: { id: run, total } }, { timeout: 15000 })
        if (!this.isVoiceCurrent(run)) return
        if (result && result.error) return this.finishVoice(result.error.indexOf('Sending:') === 0 ? result.error : 'Sending: ' + result.error, run)
        for (let offset = 0; offset < total; offset += VOICE_CHUNK) {
          if (!this.isVoiceCurrent(run)) return
          const end = Math.min(total, offset + VOICE_CHUNK)
          result = await this.request({ method: 'voice_chunk', params: { id: run, total, offset, chunk: voiceBase64(bytes, offset, end) } }, { timeout: 15000 })
          if (!this.isVoiceCurrent(run)) return
          if (result && result.error) return this.finishVoice(result.error.indexOf('Sending:') === 0 ? result.error : 'Sending: ' + result.error, run)
        }
        this.state.voiceStage = 'recognizing'
        this.scrivi('Recognizing...')
        step = 'Recognizing'
        result = await this.request({ method: 'voice_transcribe', params: { id: run } }, { timeout: VOICE_REQUEST_TIMEOUT })
        if (!this.isVoiceCurrent(run)) return
        if (result && result.error) return this.finishVoice(result.error.indexOf('Recognizing:') === 0 ? result.error : 'Recognizing: ' + result.error, run)
        const text = result && typeof result.text === 'string' ? result.text.trim() : ''
        if (!text) return this.finishVoice('I heard nothing. Try again', run)
        try { push({ url: 'page/attesa.page', params: JSON.stringify({ text }) }) } catch (e) {
          return this.finishVoice('Question: could not open waiting page', run)
        }
        if (this.state.destroyed) return
        this.resetVoiceScreen()
        this.state.voiceActive = false
        this.state.voiceRun++
        this.state.voiceStage = ''
        this.state.busy = false
        this.state.voiceStopped = true
        this.setVoiceType('Type')
        if (this.state.askButton) this.state.askButton.setProperty(hmUI.prop.MORE, { text: 'Ask Iris' })
        try { rmSync({ path: VOICE_FILE }) } catch (e) {}
      } catch (e) {
        if (!this.isVoiceCurrent(run)) return
        this.finishVoice(step + ': phone did not answer', run)
      }
    },

    finishVoice(message, run, holdScreen = true, color = 0xf87171) {
      if (!this.isVoiceCurrent(run)) return
      const stage = this.state.voiceStage
      if (stage === 'sending' || stage === 'recognizing') this.cancelPhoneVoice(run)
      const recorder = this.state.voiceRecorder
      const shouldStop = !!recorder && ['recording', 'stopping'].includes(stage) && !this.state.voiceStopped
      this.state.voiceActive = false
      this.state.voiceRun++
      this.state.voiceStage = ''
      clearTimeout(this.state.voiceTimer)
      clearTimeout(this.state.voiceStartTimer)
      clearTimeout(this.state.voiceStopTimer)
      clearTimeout(this.state.voicePollTimer)
      this.state.voiceTimer = this.state.voiceStartTimer = this.state.voiceStopTimer = this.state.voicePollTimer = null
      this.state.voiceWaiting = false
      if (shouldStop) { try { recorder.stop(); this.state.voiceStopped = true } catch (e) {} }
      this.state.busy = false
      this.setVoiceType('Type')
      if (this.state.askButton) this.state.askButton.setProperty(hmUI.prop.MORE, { text: 'Ask Iris' })
      try { rmSync({ path: VOICE_FILE }) } catch (e) {}
      this.scrivi(message, color)
      this.clearVoiceErrorTimer()
      if (holdScreen) {
        this.keepVoiceScreen()
        this.state.voiceErrorTimer = setTimeout(() => {
          this.state.voiceErrorTimer = null
          if (!this.state.destroyed && !this.state.voiceActive) this.resetVoiceScreen()
        }, 10000)
      } else this.resetVoiceScreen()
    },

    cancelPhoneVoice(run) {
      try { this.request({ method: 'voice_cancel', params: { id: run } }, { timeout: 5000 }).catch(() => {}) } catch (e) {}
    },

    onDestroy() {
      const recorder = this.state.voiceRecorder
      if (this.state.voiceActive && (this.state.voiceStage === 'sending' || this.state.voiceStage === 'recognizing')) this.cancelPhoneVoice(this.state.voiceRun)
      this.state.destroyed = true
      this.state.inputRun++
      this.state.voiceRun++
      this.state.voiceActive = false
      clearTimeout(this.state.voiceTimer)
      clearTimeout(this.state.voiceStartTimer)
      clearTimeout(this.state.voiceStopTimer)
      clearTimeout(this.state.voicePollTimer)
      this.clearVoiceErrorTimer()
      if (recorder && ['recording', 'stopping'].includes(this.state.voiceStage) && !this.state.voiceStopped) { try { recorder.stop() } catch (e) {} }
      this.state.voiceRecorder = null
      try { rmSync({ path: VOICE_FILE }) } catch (e) {}
      this.resetVoiceScreen()
      this.state.occhi && this.state.occhi.ferma()
    },
  }),
)
