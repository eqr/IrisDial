const ADDRESS = 'speech_url'
const API_KEY = 'speech_key'
const LANGUAGE = 'speech_language'
const MAX_AUDIO_BYTES = 256 * 1024
const REQUEST_TIMEOUT = 75000
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function base64(bytes) {
  let value = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], hasB = i + 1 < bytes.length, hasC = i + 2 < bytes.length
    const b = hasB ? bytes[i + 1] : 0, c = hasC ? bytes[i + 2] : 0
    value += BASE64[a >> 2] + BASE64[((a & 3) << 4) | (b >> 4)] +
      (hasB ? BASE64[((b & 15) << 2) | (c >> 6)] : '=') +
      (hasC ? BASE64[c & 63] : '=')
  }
  return value
}

function bodyObject(body) {
  if (body && typeof body === 'object') return body
  if (typeof body !== 'string') return null
  try { return JSON.parse(body) } catch (e) { return null }
}

export function createSpeech({ fetch, get }) {
  const value = (key) => {
    try { return String(get(key) || '').trim() } catch (e) { return '' }
  }

  function missing() {
    return !value(ADDRESS) ? 'address' : !value(API_KEY) ? 'key' : ''
  }

  function config() {
    const address = value(ADDRESS)
    const key = value(API_KEY)
    if (!address || !key) throw new Error('Speech settings: enter the service address and API key')
    const origin = address.replace(/\/+$/, '')
    if (!/^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(origin)) throw new Error('Speech service address must be an HTTPS origin')
    const language = value(LANGUAGE)
    if (language && !/^[a-z]{2}$/.test(language)) throw new Error('Speech language must be two lowercase letters')
    return { address: origin, key, language }
  }

  async function transcribe(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new Error('Recording: audio is empty')
    if (bytes.length > MAX_AUDIO_BYTES) throw new Error('Recording too long')
    const settings = config()
    const request = {
      mimeType: 'audio/x-zepp-opus',
      audio: base64(bytes),
    }
    if (settings.language) request.language = settings.language
    let response
    try {
      response = await fetch({
        method: 'POST',
        url: settings.address + '/api/v1/audio/transcriptions',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': settings.key },
        body: JSON.stringify(request),
        timeout: REQUEST_TIMEOUT,
      })
    } catch (e) {
      throw new Error('Speech service did not answer')
    }
    if (!response || response.status < 200 || response.status >= 300) {
      const status = response && response.status
      if (status === 401 || status === 403) throw new Error('Speech key rejected')
      if (status === 409) throw new Error('ChatGPT is not connected in the speech service')
      if (status === 413) throw new Error('Recording too long')
      if (status === 503) throw new Error('Speech service busy')
      if (status === 502 || status === 504 || !status) throw new Error('Speech service did not answer')
      throw new Error('Speech service error (' + status + ')')
    }
    const result = bodyObject(response.body)
    if (!result || typeof result.text !== 'string') throw new Error('Speech service returned an invalid answer')
    return result.text.trim()
  }

  return { missing, transcribe }
}
