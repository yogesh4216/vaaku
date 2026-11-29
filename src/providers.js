// External services. Every one is optional: with no keys, Vaakku uses the
// browser's speech recognition and voice, and the rule-based engine.

const env = (k, d = '') => (process.env[k] || d).trim();

function config() {
  const sarvamKey = env('SARVAM_API_KEY');
  const llmBase = env('LLM_BASE_URL', sarvamKey ? 'https://api.sarvam.ai/v1' : '');
  return {
    sarvamKey,
    sttModel: env('SARVAM_STT_MODEL', 'saaras:v4'),
    sttMode: env('SARVAM_STT_MODE', 'transcribe'),
    ttsModel: env('SARVAM_TTS_MODEL', 'bulbul:v3'),
    ttsSpeaker: env('SARVAM_TTS_SPEAKER', 'gokul'),
    llmBase: llmBase.replace(/\/$/, ''),
    llmKey: env('LLM_API_KEY', sarvamKey),
    llmModel: env('LLM_MODEL', sarvamKey && !env('LLM_BASE_URL') ? 'sarvam-105b-conversations' : ''),
    llmTimeoutMs: Number(env('LLM_TIMEOUT_MS', '4000')),
    ntfyTopic: env('NTFY_TOPIC'),
  };
}

function capabilities() {
  const c = config();
  return {
    stt: c.sarvamKey ? 'sarvam' : 'browser',
    tts: c.sarvamKey ? 'sarvam' : 'browser',
    llm: Boolean(c.llmBase && c.llmKey && c.llmModel),
    llmModel: c.llmModel || null,
    alerts: c.ntfyTopic ? 'ntfy' : 'caregiver page',
  };
}

async function withTimeout(ms, fn) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try { return await fn(ctl.signal); } finally { clearTimeout(timer); }
}

// Sarvam speech-to-text. keyterms bias recognition towards family names and phrasebook words.
async function transcribe(audioBuffer, mime, { language = 'ta-IN', keyterms = [] } = {}) {
  const c = config();
  if (!c.sarvamKey) throw new Error('SARVAM_API_KEY not set');
  const form = new FormData();
  form.append('file', new Blob([audioBuffer], { type: mime || 'audio/wav' }), 'speech.wav');
  form.append('model', c.sttModel);
  form.append('mode', c.sttMode);
  form.append('language_code', language);
  if (c.sttModel === 'saaras:v4' && keyterms.length) {
    form.append('keyterms', JSON.stringify(keyterms.slice(0, 50).map((k) => k.slice(0, 64))));
  }
  const res = await withTimeout(15000, (signal) => fetch('https://api.sarvam.ai/speech-to-text', {
    method: 'POST', headers: { 'api-subscription-key': c.sarvamKey }, body: form, signal,
  }));
  if (!res.ok) throw new Error(`Sarvam STT ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = await res.json();
  return { transcript: json.transcript || '', language: json.language_code || language };
}

// Sarvam text-to-speech. Returns a WAV buffer.
async function speak(text, language = 'ta-IN') {
  const c = config();
  if (!c.sarvamKey) return null;
  const res = await withTimeout(15000, (signal) => fetch('https://api.sarvam.ai/text-to-speech', {
    method: 'POST',
    headers: { 'api-subscription-key': c.sarvamKey, 'content-type': 'application/json' },
    body: JSON.stringify({ text: text.slice(0, 2500), language_code: language, model: c.ttsModel, speaker: c.ttsSpeaker, pace: 0.9 }),
    signal,
  }));
  if (!res.ok) throw new Error(`Sarvam TTS ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = await res.json();
  return json.audios?.[0] ? Buffer.from(json.audios[0], 'base64') : null;
}

// Any OpenAI-compatible chat endpoint (Sarvam by default when SARVAM_API_KEY is set).
async function chatJSON(system, user) {
  const c = config();
  if (!(c.llmBase && c.llmKey && c.llmModel)) return null;
  const res = await withTimeout(c.llmTimeoutMs, (signal) => fetch(`${c.llmBase}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${c.llmKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: c.llmModel,
      temperature: 0.3,
      max_tokens: 600,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
    signal,
  }));
  if (!res.ok) throw new Error(`LLM ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = await res.json();
  const content = json.choices?.[0]?.message?.content || '';
  const match = content.match(/\{[\s\S]*\}/);
  return match ? JSON.parse(match[0]) : null;
}

// Push notification to the caregiver's phone through ntfy.sh (free, no account needed).
async function notifyCaregiver(title, message) {
  const c = config();
  if (!c.ntfyTopic) return false;
  try {
    await withTimeout(5000, (signal) => fetch(`https://ntfy.sh/${encodeURIComponent(c.ntfyTopic)}`, {
      method: 'POST', body: message, signal,
      headers: { Title: title.replace(/[^\x20-\x7E]/g, ''), Priority: 'urgent', Tags: 'rotating_light' },
    }));
    return true;
  } catch { return false; }
}

module.exports = { config, capabilities, transcribe, speak, chatJSON, notifyCaregiver };
