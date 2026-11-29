// Vaakku server. Zero dependencies: run `node server.js` (Node 18+).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Minimal .env loader (no dotenv dependency).
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* no .env: keyless mode */ }

const store = require('./src/store');
const engine = require('./src/engine');
const providers = require('./src/providers');
const { aiSuggest, merge } = require('./src/ai');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

const requests = new Map(); // requestId -> { tokens, suggestions, transcript, at }
const ttsCache = new Map();
const data = () => store.get();

function send(res, status, body, type = 'application/json') {
  const payload = type === 'application/json' ? JSON.stringify(body) : body;
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(payload);
}

function readBody(req, limit = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('Body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const readJSON = async (req) => { const b = await readBody(req); return b.length ? JSON.parse(b.toString('utf8')) : {}; };

// Accuracy counts only real spoken attempts; typed and sample inputs are reported separately.
function stats(d) {
  const all = d.attempts || [];
  const attempts = all.filter((a) => (a.source || 'voice') === 'voice');
  const picked = attempts.filter((a) => Number.isInteger(a.pickedRank));
  const avg = (xs) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null);
  return {
    attempts: attempts.length,
    typedOrSample: all.length - attempts.length,
    picked: picked.length,
    top1: picked.length ? +(picked.filter((a) => a.pickedRank === 0).length / picked.length).toFixed(3) : null,
    top3: picked.length ? +(picked.filter((a) => a.pickedRank < 3).length / picked.length).toFixed(3) : null,
    avgEngineMs: avg(attempts.map((a) => a.engineMs).filter(Number.isFinite)),
    avgAsrMs: avg(attempts.map((a) => a.asrMs).filter(Number.isFinite)),
    avgSpeechToOptionsMs: avg(picked.map((a) => a.uiMs).filter(Number.isFinite)),
  };
}

function learnedSummary(d) {
  const label = (id) => {
    const p = d.phrases.find((x) => x.id === id);
    if (p) return p.en;
    const m = id.match(/^c:([^:]+):(\w+)$/);
    const c = m && d.contacts.find((x) => x.id === m[1]);
    return c ? `${m[2] === 'call' ? 'Call' : m[2] === 'see' ? 'See' : 'Where is'} ${c.name}` : id;
  };
  return Object.entries(d.learned || {}).map(([key, ids]) => {
    const [id, n] = Object.entries(ids).sort((a, b) => b[1] - a[1])[0];
    return { word: d.wordsHeard?.[key] || key, means: label(id), times: n };
  }).sort((a, b) => b.times - a.times).slice(0, 50);
}

function keyterms(d) {
  const terms = new Set();
  for (const c of d.contacts) [c.name, c.name_ta, ...(c.nicknames || [])].filter(Boolean).forEach((t) => terms.add(t));
  for (const p of d.phrases) (p.keys || []).slice(0, 2).forEach((k) => terms.add(k));
  return [...terms].slice(0, 50);
}

function resolveAction(d, action) {
  if (!action || action.type !== 'call') return null;
  const c = d.contacts.find((x) => x.id === action.contact);
  return c ? { type: 'call', contact: c.id, name: c.name, name_ta: c.name_ta, phone: c.phone || '' } : null;
}

async function raiseAlert(d, emergency, transcript) {
  const alert = { id: crypto.randomUUID(), at: new Date().toISOString(), kind: emergency.id, ta: emergency.ta, en: emergency.en, transcript, acknowledged: false, pushed: false };
  d.alerts = [...(d.alerts || []), alert].slice(-100);
  store.save();
  alert.pushed = await providers.notifyCaregiver(`Vaakku alert: ${d.profile.name}`, `${emergency.en}\nHeard: "${transcript}"\n${alert.at}`);
  store.save();
  return alert;
}

const routes = {
  'GET /api/config': async () => {
    const d = data();
    return { capabilities: providers.capabilities(), profile: d.profile, language: d.profile.language || 'ta-IN', contacts: d.contacts.map(({ id, name, name_ta, relation }) => ({ id, name, name_ta, relation })), page: engine.PAGE };
  },

  'POST /api/stt': async (req) => {
    const d = data();
    const audio = await readBody(req);
    const t0 = Date.now();
    const out = await providers.transcribe(audio, req.headers['content-type'], { language: d.profile.language || 'ta-IN', keyterms: keyterms(d) });
    return { ...out, asrMs: Date.now() - t0, provider: 'sarvam' };
  },

  'POST /api/suggest': async (req) => {
    const d = data();
    const body = await readJSON(req);
    const transcript = String(body.transcript || '').slice(0, 500);
    const alternatives = (Array.isArray(body.alternatives) ? body.alternatives : []).map(String).slice(0, 4);
    const tokens = engine.tokenize(transcript);

    // While options are on screen, "onnu" / "rendu" / "illa" control the list.
    if (body.choosingRequestId && requests.has(body.choosingRequestId)) {
      const choice = engine.parseChoice(tokens);
      if (choice) return { type: 'choice', choice: choice.type, index: choice.index ?? null };
    }

    // Safety first: fixed rules, no AI, no waiting.
    const emergency = engine.detectEmergency([...tokens, ...alternatives.flatMap((a) => engine.tokenize(a))]);
    if (emergency) {
      const alert = await raiseAlert(d, emergency, transcript);
      return { type: 'emergency', emergency, alertId: alert.id, pushed: alert.pushed };
    }

    const t0 = Date.now();
    const now = body.clientHour != null ? new Date(new Date().setHours(Number(body.clientHour), 0, 0, 0)) : new Date();
    const ruled = engine.rank(d, { transcript, alternatives, now });
    let suggestions = ruled.ranked;
    let mode = 'rules';
    if (providers.capabilities().llm && transcript.trim()) {
      try {
        const ai = await aiSuggest(d, { transcript, alternatives, slot: ruled.slot, ruleRanked: ruled.ranked });
        if (ai.length) { suggestions = merge(ruled.ranked, ai, d); mode = 'rules + AI'; }
      } catch (e) {
        mode = 'rules (AI unavailable)';
        console.warn('[ai]', e.message);
      }
    }
    const engineMs = Date.now() - t0;
    const requestId = crypto.randomUUID();
    requests.set(requestId, { tokens: ruled.tokens, suggestions, transcript, at: Date.now() });
    for (const [id, r] of requests) if (Date.now() - r.at > 30 * 60 * 1000) requests.delete(id);

    d.wordsHeard = d.wordsHeard || {};
    for (const t of ruled.tokens) d.wordsHeard[t.key] = t.raw;
    d.attempts = [...(d.attempts || []), { id: requestId, at: new Date().toISOString(), transcript, confidence: body.confidence ?? null, asrMs: Number.isFinite(body.asrMs) ? body.asrMs : null, engineMs, mode, pickedRank: null, pages: 1, source: body.source || 'voice' }].slice(-1000);
    store.save();

    return {
      type: 'suggestions', requestId, mode, engineMs, slot: ruled.slot,
      heard: ruled.tokens.map((t) => t.raw),
      suggestions: suggestions.map(({ id, ta, en, source, why, score, action }) => ({ id, ta, en, source, why, score, call: action?.type === 'call' })),
    };
  },

  'POST /api/select': async (req) => {
    const d = data();
    const body = await readJSON(req);
    const r = requests.get(body.requestId);
    if (!r) return { status: 404, error: 'Unknown request. Please speak again.' };
    const rank = r.suggestions.findIndex((s) => s.id === body.id);
    if (rank < 0) return { status: 400, error: 'Unknown suggestion' };
    let item = r.suggestions[rank];
    if (item.fresh) {
      // The AI wrote a new sentence and the user chose it: keep it in the phrasebook.
      const phrase = { id: `u_${Date.now().toString(36)}`, ta: item.ta, en: item.en, keys: r.tokens.map((t) => t.raw), times: [], category: 'learned', custom: true };
      d.phrases.push(phrase);
      item = { ...item, id: phrase.id };
    }
    engine.learn(d, r.tokens, item.id);
    const attempt = d.attempts.find((a) => a.id === body.requestId);
    if (attempt) { attempt.pickedRank = rank; if (Number.isFinite(body.uiMs)) attempt.uiMs = body.uiMs; }
    d.history = [...(d.history || []), { at: new Date().toISOString(), heard: r.transcript, ta: item.ta, en: item.en, id: item.id, rank: rank + 1, via: body.via || 'voice' }].slice(-500);
    store.save();
    return { speak: { ta: item.ta, en: item.en }, action: resolveAction(d, item.action), rank: rank + 1 };
  },

  'POST /api/reject': async (req) => {
    const d = data();
    const body = await readJSON(req);
    const r = requests.get(body.requestId);
    if (!r) return { ok: false };
    const page = Number(body.page) || 0;
    const ids = r.suggestions.slice(page * engine.PAGE, page * engine.PAGE + engine.PAGE).map((s) => s.id);
    engine.reject(d, r.tokens, ids);
    const attempt = d.attempts.find((a) => a.id === body.requestId);
    if (attempt) attempt.pages = Math.max(attempt.pages || 1, page + 2);
    store.save();
    return { ok: true };
  },

  'POST /api/tts': async (req) => {
    const body = await readJSON(req);
    const text = String(body.text || '').slice(0, 500);
    if (!text || !providers.capabilities().tts.startsWith('sarvam')) return { status: 204 };
    const key = `${body.lang || 'ta-IN'}|${text}`;
    let wav = ttsCache.get(key);
    if (!wav) { wav = await providers.speak(text, body.lang || 'ta-IN'); if (wav) ttsCache.set(key, wav); }
    return wav ? { raw: wav, type: 'audio/wav' } : { status: 204 };
  },

  'POST /api/alert': async (req) => {
    const body = await readJSON(req);
    const sos = engine.EMERGENCIES.find((e) => e.id === 'help');
    const alert = await raiseAlert(data(), { id: body.kind || 'sos', ta: sos.ta, en: sos.en }, String(body.transcript || 'SOS button'));
    return { alertId: alert.id, pushed: alert.pushed };
  },

  'POST /api/alerts/ack': async (req) => {
    const d = data();
    const body = await readJSON(req);
    const a = (d.alerts || []).find((x) => x.id === body.id);
    if (a) { a.acknowledged = true; a.acknowledgedAt = new Date().toISOString(); store.save(); }
    return { ok: Boolean(a) };
  },

  'GET /api/state': async () => {
    const d = data();
    return {
      profile: d.profile, contacts: d.contacts, phrases: d.phrases, capabilities: providers.capabilities(),
      stats: stats(d), learned: learnedSummary(d),
      history: (d.history || []).slice(-50).reverse(), alerts: (d.alerts || []).slice(-20).reverse(),
    };
  },

  'PUT /api/profile': async (req) => {
    const d = data();
    const body = await readJSON(req);
    d.profile = { ...d.profile, ...pick(body, ['name', 'display_ta', 'language']) };
    store.save();
    return { profile: d.profile };
  },

  'PUT /api/contacts': async (req) => {
    const d = data();
    const body = await readJSON(req);
    if (!Array.isArray(body.contacts)) return { status: 400, error: 'contacts must be a list' };
    d.contacts = body.contacts.filter((c) => c && c.name).map((c) => ({
      id: String(c.id || c.name).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40) || crypto.randomUUID().slice(0, 8),
      name: String(c.name).slice(0, 60), name_ta: String(c.name_ta || c.name).slice(0, 60),
      dative_ta: c.dative_ta ? String(c.dative_ta).slice(0, 60) : '', accusative_ta: c.accusative_ta ? String(c.accusative_ta).slice(0, 60) : '',
      relation: String(c.relation || '').slice(0, 40), phone: String(c.phone || '').replace(/[^+\d]/g, '').slice(0, 16),
      nicknames: (Array.isArray(c.nicknames) ? c.nicknames : String(c.nicknames || '').split(',')).map((n) => String(n).trim()).filter(Boolean).slice(0, 10),
    }));
    store.save();
    return { contacts: d.contacts };
  },

  'POST /api/phrases': async (req) => {
    const d = data();
    const body = await readJSON(req);
    if (!body.ta || !body.en) return { status: 400, error: 'Tamil and English text are required' };
    const keys = (Array.isArray(body.keys) ? body.keys : String(body.keys || '').split(',')).map((k) => String(k).trim()).filter(Boolean);
    const phrase = { id: `u_${Date.now().toString(36)}`, ta: String(body.ta).slice(0, 200), en: String(body.en).slice(0, 200), keys: keys.length ? keys : String(body.ta).split(/\s+/), times: Array.isArray(body.times) ? body.times : [], category: 'caregiver', custom: true };
    d.phrases.push(phrase);
    store.save();
    return { phrase };
  },

  'DELETE /api/phrases': async (req, url) => {
    const d = data();
    const id = url.searchParams.get('id');
    const before = d.phrases.length;
    d.phrases = d.phrases.filter((p) => p.id !== id);
    store.save();
    return { removed: before - d.phrases.length };
  },

  'POST /api/reset': async () => { store.reset(); requests.clear(); return { ok: true }; },
};

function pick(obj, keys) { return Object.fromEntries(keys.filter((k) => obj[k] != null).map((k) => [k, String(obj[k]).slice(0, 80)])); }

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  if (rel === '/caregiver') rel = '/caregiver.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) return send(res, 403, { error: 'Forbidden' });
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const handler = routes[`${req.method} ${url.pathname}`];
  if (!handler) {
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
    return serveStatic(req, res, url);
  }
  try {
    const out = await handler(req, url);
    if (out?.raw) { res.writeHead(200, { 'content-type': out.type, 'cache-control': 'no-store' }); return res.end(out.raw); }
    if (out?.status === 204) { res.writeHead(204); return res.end(); }
    if (out?.status) return send(res, out.status, { error: out.error });
    return send(res, 200, out);
  } catch (e) {
    console.error(`[${req.method} ${url.pathname}]`, e.message);
    return send(res, 500, { error: e.message });
  }
});

store.load();
if (require.main === module) {
  server.listen(PORT, () => {
    const c = providers.capabilities();
    console.log(`Vaakku running on http://localhost:${PORT}`);
    console.log(`  speech-to-text: ${c.stt} · voice: ${c.tts} · AI re-ranking: ${c.llm ? c.llmModel : 'off (rules only)'} · alerts: ${c.alerts}`);
    console.log(`  caregiver page: http://localhost:${PORT}/caregiver`);
  });
}

module.exports = { server, routes };
