// Impostazioni di Iris Dial nell'app Zepp del telefono: le quattro informazioni per arrivare a Hermes.
// Restano sul telefono (settingsStorage) e l'orologio non le vede mai.
import { BUILD } from '../shared/build'

const CAMPI = [
  ['tunnel_url', 'Tunnel address', 'https://iris.yourdomain.com'],
  ['cf_client_id', 'Cloudflare · Client ID', 'xxxxxxxx.access'],
  ['cf_client_secret', 'Cloudflare · Client Secret', 'paste the secret'],
  ['hermes_key', 'Hermes API key', 'paste the API key'],
  ['speech_url', 'Speech service address (optional)', 'https://speech.yourdomain.com'],
  ['speech_key', 'Speech API key', 'paste the API key'],
  ['speech_language', 'Speech language (optional)', 'en; leave blank to detect'],
]

AppSettingsPage({
  build(props) {
    const s = props.settingsStorage
    const nascosto = (v) => (v ? '•'.repeat(Math.min(12, v.length)) + ' (saved)' : '')
    return Section({}, [
      Text({ paragraph: true, style: { fontSize: '13px', color: '#666', marginBottom: '8px' } }, [
        'Build ' + BUILD + '. Enter your Cloudflare tunnel details and Hermes API key. They stay on your phone. Optional speech settings send recordings only to the configured HTTPS service.',
      ]),
      ...CAMPI.map(([key, label, ph]) => {
        const segreto = key === 'cf_client_secret' || key === 'hermes_key' || key === 'speech_key'
        return TextInput({
          label,
          placeholder: ph,
          value: segreto ? nascosto(s.getItem(key)) : s.getItem(key) || '',
          onChange: (v) => {
            v = String(v || '').trim()
            if (segreto && v.endsWith('(saved)')) return
            s.setItem(key, v)
            if (key === 'tunnel_url' || key === 'hermes_key') s.removeItem('session_id') // server nuovo: sessione nuova
          },
        })
      }),
      View({ style: { marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '8px' } }, [
        Button({ label: 'Test connection', color: 'primary', onClick: () => s.setItem('test_run', String(Date.now())) }),
        Text({ style: { fontSize: '14px', marginTop: '6px' } }, [s.getItem('test_result') || '']),
        Button({ label: 'New chat', onClick: () => { s.removeItem('session_id'); s.setItem('test_result', 'The next question will start a new chat') } }),
      ]),
    ])
  },
})
