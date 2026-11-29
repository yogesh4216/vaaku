// Vaakku patient screen: speak → see 3 full sentences → pick by voice → it is spoken aloud.
const $ = (id) => document.getElementById(id);
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const TA_NUM = ['ஒன்னு', 'ரெண்டு', 'மூணு'];
const SAMPLES = ['thanni… maathirai', 'தண்ணி… மாத்திரை', 'Priya… phone', 'kanna', 'nenju… vali', 'kaal vali'];
const S = { cfg: null, req: null, page: 0, choosing: false, listening: false, busy: false, speechEndAt: 0, uiMs: null, rec: null, sr: null, alertId: null, alarm: null, spoken: null,
  voiceMode: false, autoSession: false, auto: { until: 0, rounds: 0 } };

// With a PIN set on the server, a signed-out device is sent to the PIN screen.
function checkPin(res) { if (res.status === 401) location.href = `/login?next=${encodeURIComponent(location.pathname)}`; }

async function api(path, body, method) {
  const res = await fetch(path, { method: method || (body ? 'POST' : 'GET'), headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  checkPin(res);
  if (!res.ok) { let msg = res.statusText; try { msg = (await res.json()).error || msg; } catch {} throw new Error(msg); }
  return res.json();
}

function toast(msg, ms = 2600) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

function setStatus(ta, en) { $('status').innerHTML = `<span class="ta">${ta}</span><small>${en}</small>`; }
function setMic(state) {
  const mic = $('mic');
  mic.classList.toggle('listening', state === 'listening' || state === 'choice');
  mic.classList.toggle('busy', state === 'busy');
  $('micLabel').innerHTML = {
    idle: '<span class="ta">தட்டி பேசுங்க</span> · Tap and speak',
    listening: '<span class="ta">கேட்கிறேன்…</span> · Listening, tap to stop',
    choice: '<span class="ta">ஒன்னு · ரெண்டு · மூணு?</span> · Say a number',
    busy: '<span class="ta">யோசிக்கிறேன்…</span> · Thinking',
  }[state];
}
const setLevel = (rms) => $('mic').style.setProperty('--level', String(1 + Math.min(0.45, rms * 8)));

function slotName(h = new Date().getHours()) {
  if (h >= 5 && h < 11) return ['காலை', 'Morning'];
  if (h >= 11 && h < 16) return ['மதியம்', 'Afternoon'];
  if (h >= 16 && h < 20) return ['மாலை', 'Evening'];
  return ['இரவு', 'Night'];
}

function idle() {
  cancelAutoListen();
  S.choosing = false; S.req = null; S.page = 0;
  $('cards').innerHTML = '';
  $('chooseHint').classList.add('hidden');
  $('empty').classList.remove('hidden');
  setStatus('என்ன சொல்லணும்?', 'What would you like to say?');
  setMic('idle');
}

function showHeard(text, { confidence, ms } = {}) {
  const parts = [`<span class="label">Heard</span><span class="text">“${escapeHtml(text)}”</span>`];
  if (Number.isFinite(confidence) && confidence > 0) parts.push(`<span class="badge">confidence ${confidence.toFixed(2)}</span>`);
  if (Number.isFinite(ms)) parts.push(`<span class="badge ${ms < 2500 ? 'fast' : ''}">${ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`}</span>`);
  $('heard').innerHTML = parts.join(' ');
}
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- hands-free choosing ----------
// After he speaks and the options appear, the mic keeps listening for "onnu / rendu / moonu / illa"
// for up to 30 seconds, so choosing needs no second tap. Typed and sample tries don't turn this on.
const AUTO_LISTEN_MS = 30000;

function keepListeningForChoice() {
  if (!S.voiceMode || !S.choosing || S.listening || S.busy || Date.now() > S.auto.until) return;
  startListening({ auto: true });
}

function cancelAutoListen() {
  S.auto.until = 0;
  if (!S.listening || !S.autoSession) return;
  S.listening = false; setLevel(0);
  if (S.sr) { S.sr.discarded = true; S.sr.abort(); }
  if (S.rec) { S.rec.stop(); S.rec = null; }
  setMic('idle');
}

// ---------- listening ----------
async function startListening({ auto = false } = {}) {
  if (S.busy || S.listening) return;
  stopSpeaking();
  try {
    if (S.cfg.capabilities.stt === 'sarvam' && navigator.mediaDevices?.getUserMedia) {
      S.rec = new WavRecorder();
      await S.rec.start({ onLevel: setLevel, onAutoStop: () => stopListening() });
    } else if (SR) {
      startBrowserRecognition(auto);
    } else {
      $('typebox').classList.remove('hidden');
      toast('Speech recognition needs Chrome. You can type instead.');
      return;
    }
    S.listening = true;
    S.autoSession = auto;
    setMic(auto ? 'choice' : 'listening');
    if (!auto) $('heard').innerHTML = '<span class="label">Listening</span>';
  } catch (e) {
    toast(e.name === 'NotAllowedError' ? 'Please allow microphone access.' : `Mic error: ${e.message}`);
    if (auto) S.auto.until = 0;
    S.listening = false; setMic('idle');
  }
}

function startBrowserRecognition(auto) {
  const sr = new SR();
  sr.lang = S.cfg.language || 'ta-IN';
  sr.interimResults = true;
  sr.maxAlternatives = 3;
  sr.continuous = false;
  let finalText = '', interim = '', confidence = null, alternatives = [];
  sr.onresult = (e) => {
    interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) {
        finalText += r[0].transcript;
        confidence = r[0].confidence;
        alternatives = Array.from(r).slice(1).map((a) => a.transcript);
      } else interim += r[0].transcript;
    }
    $('heard').innerHTML = `<span class="label">Hearing</span><span class="text">${escapeHtml(finalText + interim)}</span>`;
    setLevel(0.03 + Math.random() * 0.03);
  };
  sr.onerror = (e) => {
    if (e.error === 'no-speech' || e.error === 'aborted') return;
    toast(e.error === 'not-allowed' ? 'Please allow microphone access.' : `Speech error: ${e.error}`);
    S.auto.until = 0; // a broken mic: don't keep retrying
  };
  sr.onend = () => {
    if (S.sr === sr) S.sr = null;
    if (sr.discarded) return; // cancelled: he tapped a card, typed, or the screen changed
    S.listening = false; setLevel(0);
    S.speechEndAt = performance.now();
    const text = (finalText || interim).trim();
    if (text) handleTranscript(text, { confidence, alternatives, auto });
    else if (auto && S.choosing) { setMic('idle'); setTimeout(keepListeningForChoice, 250); }
    else { setMic('idle'); setStatus('கேட்கல, மீண்டும் சொல்லுங்க', "I didn't catch that. Please try again."); $('heard').innerHTML = ''; }
  };
  S.sr = sr;
  sr.start();
}

async function stopListening() {
  if (!S.listening) return;
  if (S.sr) { S.sr.stop(); return; }
  if (S.rec) {
    const rec = S.rec, auto = S.autoSession;
    S.listening = false;
    const wav = rec.stop();
    S.rec = null; setLevel(0);
    // Waiting for a choice and he said nothing: listen again without sending silence to Sarvam.
    if (auto && !rec.spoke) { setMic('idle'); return keepListeningForChoice(); }
    S.speechEndAt = performance.now();
    setMic('busy');
    try {
      const res = await fetch('/api/stt', { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav });
      checkPin(res);
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || 'Speech-to-text failed');
      if (!out.transcript?.trim()) {
        setMic('idle');
        if (auto && S.choosing) return keepListeningForChoice();
        setStatus('கேட்கல, மீண்டும் சொல்லுங்க', "I didn't catch that. Please try again."); return;
      }
      handleTranscript(out.transcript, { asrMs: out.asrMs, auto });
    } catch (e) { toast(e.message); setMic('idle'); S.auto.until = 0; }
  }
}

// ---------- understanding ----------
async function handleTranscript(text, opts = {}) {
  text = String(text || '').trim();
  if (!text) return;
  if (opts.source) { cancelAutoListen(); S.voiceMode = false; } else S.voiceMode = true;
  if (!S.speechEndAt || opts.source) S.speechEndAt = performance.now();
  S.busy = true; setMic('busy');
  showHeard(text, { confidence: opts.confidence });
  try {
    const resp = await api('/api/suggest', {
      transcript: text, alternatives: opts.alternatives || [], confidence: opts.confidence ?? null,
      asrMs: opts.asrMs ?? null, choosingRequestId: S.choosing ? S.req?.requestId : null,
      clientHour: new Date().getHours(), source: opts.source || 'voice',
    });
    if (resp.type === 'choice') {
      if (resp.choice === 'pick') await choose(S.page * S.cfg.page + resp.index, 'voice');
      else await more();
    } else if (resp.type === 'emergency') {
      showEmergency(resp.emergency, resp);
    } else {
      S.req = resp; S.page = 0; S.choosing = true;
      S.uiMs = Math.round(performance.now() - S.speechEndAt);
      renderCards();
      showHeard(text, { confidence: opts.confidence, ms: S.uiMs });
      // New options: listen for his choice. Stop after 3 rounds in a row of hearing something
      // that isn't a choice (a TV or other people talking), so it doesn't loop forever.
      S.auto.rounds = opts.auto ? S.auto.rounds + 1 : 0;
      S.auto.until = S.voiceMode && S.auto.rounds < 3 ? Date.now() + AUTO_LISTEN_MS : 0;
    }
  } catch (e) {
    toast(e.message);
  } finally {
    S.busy = false; S.speechEndAt = 0;
    if (!S.listening) setMic('idle');
    keepListeningForChoice();
  }
}

// Each topic gets an icon and colour, like a speech therapist's colour-coded board. The sentence is
// always written out too, so the icon never has to carry the meaning alone.
const CATEGORY = {
  medicine: ['💊', '#7cb8ff'], food: ['🍽️', '#5fd39a'], care: ['🛏️', '#b9a3ff'], pain: ['🤕', '#ff7b7f'],
  things: ['👓', '#ffb35c'], feeling: ['💭', '#ff9ec0'], leisure: ['📺', '#5fd6d6'], social: ['🙏', '#ffd23f'],
  call: ['📞', '#5fd39a'], family: ['👪', '#ff9ec0'],
};
const OTHER = ['💬', '#e5e5e5'];

function renderCards() {
  const n = S.cfg.page;
  let items = S.req.suggestions.slice(S.page * n, S.page * n + n);
  if (!items.length) { S.page = 0; items = S.req.suggestions.slice(0, n); toast('Back to the first options'); }
  $('empty').classList.add('hidden');
  $('chooseHint').classList.remove('hidden');
  setStatus('எது சரி?', `Which one? ${S.page ? `(more options, page ${S.page + 1})` : ''}`);
  $('cards').innerHTML = '';
  items.forEach((s, i) => {
    const b = document.createElement('button');
    const [icon, color] = CATEGORY[s.call ? 'call' : s.category] || OTHER;
    b.className = `card${i === 0 ? ' first' : ''}`;
    b.style.setProperty('--cat', color);
    b.innerHTML = `<div class="num">${i + 1}<small class="ta">${TA_NUM[i]}</small></div>
      <div><div class="ta">${escapeHtml(s.ta)}</div><div class="en"><span class="icon-inline" aria-hidden="true">${icon}</span>${escapeHtml(s.en)}</div>${s.why ? `<div class="why">${escapeHtml(s.why)}</div>` : ''}</div>
      <div class="icon" aria-hidden="true">${icon}</div>`;
    b.onclick = () => choose(S.page * n + i, 'tap');
    $('cards').appendChild(b);
  });
}

async function choose(index, via) {
  const item = S.req?.suggestions[index];
  if (!item) return;
  cancelAutoListen(); // the mic must not hear the sentence being spoken
  try {
    const out = await api('/api/select', { requestId: S.req.requestId, id: item.id, uiMs: S.uiMs, via });
    S.choosing = false;
    showSpoken(out.speak);
    await speak(out.speak.ta);
    if (out.action?.type === 'call') { hideSpoken(); showCalling(out.action); }
  } catch (e) { toast(e.message); }
}

async function more() {
  if (!S.req) return;
  api('/api/reject', { requestId: S.req.requestId, page: S.page }).catch(() => {});
  S.page += 1;
  renderCards();
  if (S.auto.until) S.auto.until = Date.now() + AUTO_LISTEN_MS; // fresh time to read the new options
}

// ---------- speaking ----------
let currentAudio = null;
function stopSpeaking() {
  if (currentAudio) { currentAudio.pause(); currentAudio = null; }
  if (window.speechSynthesis) speechSynthesis.cancel();
}

async function speak(text) {
  stopSpeaking();
  $('wave').classList.remove('still');
  const done = () => $('wave').classList.add('still');
  try {
    if (S.cfg.capabilities.tts === 'sarvam') {
      const res = await fetch('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, lang: S.cfg.language }) });
      if (res.status === 200) {
        const url = URL.createObjectURL(await res.blob());
        currentAudio = new Audio(url);
        await new Promise((resolve) => { currentAudio.onended = resolve; currentAudio.onerror = resolve; currentAudio.play().catch(resolve); });
        return done();
      }
    }
    await speakBrowser(text);
  } finally { done(); }
}

function speakBrowser(text) {
  return new Promise((resolve) => {
    if (!window.speechSynthesis) return setTimeout(resolve, 2500);
    const voices = speechSynthesis.getVoices();
    const voice = voices.find((v) => v.lang?.toLowerCase().startsWith('ta')) || null;
    if (!voice) toast('No Tamil voice on this device. Showing the sentence instead.');
    const u = new SpeechSynthesisUtterance(text);
    u.lang = S.cfg.language || 'ta-IN';
    if (voice) u.voice = voice;
    u.rate = 0.9;
    const timer = setTimeout(resolve, 12000);
    u.onend = u.onerror = () => { clearTimeout(timer); resolve(); };
    speechSynthesis.speak(u);
    if (!voice) setTimeout(resolve, 2500);
  });
}

function showSpoken(s) {
  S.spoken = s;
  $('spokenTa').textContent = s.ta;
  $('spokenEn').textContent = s.en;
  $('spoken').classList.remove('hidden');
}
function hideSpoken() { $('spoken').classList.add('hidden'); stopSpeaking(); idle(); }

// ---------- calling ----------
function showCalling(a) {
  $('callAvatar').textContent = (a.name || '?')[0];
  $('callTa').textContent = `${a.name_ta || a.name}`;
  $('callEn').textContent = a.phone ? `Calling ${a.name}…` : `Call ${a.name} (no number saved yet; add it on the caregiver page)`;
  const link = $('callLink');
  link.classList.toggle('hidden', !a.phone);
  if (a.phone) {
    link.href = `tel:${a.phone}`;
    if (matchMedia('(pointer: coarse)').matches) setTimeout(() => { location.href = link.href; }, 1200);
  }
  $('calling').classList.remove('hidden');
}

// ---------- emergency ----------
function siren(seconds = 2.4) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = 'square'; gain.gain.value = 0.18;
    osc.connect(gain); gain.connect(ctx.destination);
    for (let t = 0; t < seconds; t += 0.4) {
      osc.frequency.setValueAtTime(t % 0.8 < 0.4 ? 880 : 640, ctx.currentTime + t);
    }
    osc.start(); osc.stop(ctx.currentTime + seconds);
    return new Promise((r) => setTimeout(() => { ctx.close(); r(); }, seconds * 1000 + 50));
  } catch { return Promise.resolve(); }
}

async function showEmergency(em, info = {}) {
  cancelAutoListen();
  S.alertId = info.alertId || null;
  $('emTa').textContent = em.ta;
  $('emEn').textContent = em.en;
  $('emSub').textContent = info.pushed ? 'Caregiver phone notified · caregiver page alerted' : 'Caregiver page alerted';
  $('emergency').classList.remove('hidden');
  const loop = async () => {
    if ($('emergency').classList.contains('hidden')) return;
    await siren();
    if ($('emergency').classList.contains('hidden')) return;
    await speak(em.ta);
    S.alarm = setTimeout(loop, 4000);
  };
  loop();
}

async function cancelEmergency() {
  $('emergency').classList.add('hidden');
  clearTimeout(S.alarm); stopSpeaking();
  if (S.alertId) api('/api/alerts/ack', { id: S.alertId }).catch(() => {});
  S.alertId = null;
  idle();
}

// ---------- taps that work with shaky hands ----------
// A tremor turns one tap into two or three. Any tap within 1 s of the last one is ignored, so a second
// tap can't stop the mic it just started or hit a button that just appeared (like "Cancel" on the
// emergency screen). SOS always works. The type box, sample buttons and caregiver link are left alone.
const TAP_GAP_MS = 1000;
const TAP_EXEMPT = '#typebox, #typeToggle, #samples, .gear';
let lastTapAt = -Infinity;
function tapAllowed() {
  const now = performance.now();
  if (now - lastTapAt < TAP_GAP_MS) return false;
  lastTapAt = now;
  return true;
}

function overlayOpen() { return ['spoken', 'calling', 'emergency'].some((id) => !$(id).classList.contains('hidden')); }

// ---------- wiring ----------
function wire() {
  window.addEventListener('click', (e) => {
    if (!e.isTrusted || e.target.closest(TAP_EXEMPT)) return;
    if (e.target.closest('#sos')) { lastTapAt = performance.now(); return; }
    if (!tapAllowed()) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  // Tap anywhere: a tap on any empty spot of the screen starts the mic, so there's nothing to aim at.
  document.addEventListener('click', (e) => {
    if (e.target.closest('button, a, input, textarea, select')) return;
    if (!$('typebox').classList.contains('hidden') || overlayOpen() || S.listening || S.busy) return;
    startListening();
  });

  $('mic').onclick = () => {
    if (!S.listening) return startListening();
    if (S.autoSession) S.auto.until = 0; // he tapped to stop hands-free listening: don't restart it
    stopListening();
  };
  $('moreBtn').onclick = () => more();
  $('doneBtn').onclick = hideSpoken;
  $('repeatBtn').onclick = () => S.spoken && speak(S.spoken.ta);
  $('callClose').onclick = () => { $('calling').classList.add('hidden'); idle(); };
  $('emCancel').onclick = cancelEmergency;
  $('sos').onclick = async () => {
    const em = { ta: 'உதவி! உடனே வாங்க!', en: 'Help! Come quickly!' };
    try { const out = await api('/api/alert', { kind: 'sos', transcript: 'SOS button' }); showEmergency(em, out); } catch { showEmergency(em); }
  };
  $('typeToggle').onclick = () => { $('typebox').classList.toggle('hidden'); $('typeInput').focus(); };
  const submit = () => { const v = $('typeInput').value; $('typeInput').value = ''; handleTranscript(v, { source: 'typed' }); };
  $('typeGo').onclick = submit;
  $('typeInput').onkeydown = (e) => { if (e.key === 'Enter') submit(); };
  $('samples').innerHTML = `<span class="samples-label">No mic? Try:</span>` + SAMPLES.map((s) => `<button class="chip ta">${s}</button>`).join('');
  $('samples').querySelectorAll('.chip').forEach((c) => { c.onclick = () => handleTranscript(c.textContent, { source: 'sample' }); });
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    // A switch or key pressed twice by a shaky hand counts once, like a tap.
    const action = e.code === 'Space' || (S.choosing && (['1', '2', '3'].includes(e.key) || e.key.toLowerCase() === 'n'));
    if (action && (e.repeat || !tapAllowed())) { e.preventDefault(); return; }
    if (e.code === 'Space') { e.preventDefault(); $('mic').click(); }
    else if (['1', '2', '3'].includes(e.key) && S.choosing) choose(S.page * S.cfg.page + Number(e.key) - 1, 'key');
    else if (e.key.toLowerCase() === 'n' && S.choosing) more();
    else if (e.key === 'Escape') { if (!$('emergency').classList.contains('hidden')) cancelEmergency(); else if (!$('spoken').classList.contains('hidden')) hideSpoken(); else $('calling').classList.add('hidden'); }
  });
  if (window.speechSynthesis) { speechSynthesis.getVoices(); speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices(); }
}

(async function init() {
  wire();
  S.cfg = await api('/api/config');
  $('who').textContent = S.cfg.profile.display_ta || S.cfg.profile.name;
  const [ta, en] = slotName();
  $('slot').innerHTML = `<span class="ta">${ta}</span> · ${en}`;
  const c = S.cfg.capabilities;
  $('mode').textContent = `${c.stt === 'sarvam' ? 'Sarvam speech' : 'Browser speech'} · ${c.llm ? 'AI + rules' : 'Rules engine'}`;
  if (c.stt !== 'sarvam' && !SR) { $('typebox').classList.remove('hidden'); toast('This browser has no speech recognition. Use Chrome, or type.'); }
  idle();
})();
