// Caregiver page: family names, phrasebook, alerts, history and accuracy stats.
const $ = (id) => document.getElementById(id);
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let state = null;
let soundOn = false;
let lastAlertSeen = null;

async function api(path, body, method) {
  const res = await fetch(path, { method: method || (body ? 'POST' : 'GET'), headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401) location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || res.statusText);
  return out;
}

const pct = (x) => (x == null ? '–' : `${Math.round(x * 100)}%`);
const sec = (ms) => (ms == null ? '–' : `${(ms / 1000).toFixed(1)} s`);
const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function render() {
  const s = state.stats;
  const c = state.capabilities;
  $('caps').textContent = `${c.stt === 'sarvam' ? 'Sarvam speech' : 'Browser speech'} · ${c.llm ? `AI: ${c.llmModel}` : 'Rules engine'} · Alerts: ${c.alerts}`;
  $('stats').innerHTML = [
    [s.attempts, 'times he spoke'], [s.picked, 'sentences chosen'], [pct(s.top1), 'right on 1st option'],
    [pct(s.top3), 'right in top 3'], [sec(s.avgSpeechToOptionsMs), 'speech → options'], [s.avgEngineMs == null ? '–' : `${s.avgEngineMs} ms`, 'engine time'],
  ].map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('');

  $('statsNote').textContent = s.typedOrSample ? `${s.typedOrSample} typed or sample tries are not counted.` : '';
  $('alerts').innerHTML = state.alerts.length ? state.alerts.map((a) => `
    <div class="alert-item ${a.acknowledged ? 'ack' : ''}">
      <div class="grow"><b class="ta">${esc(a.ta)}</b><div class="note">${esc(a.en)} · heard “${esc(a.transcript)}” · ${time(a.at)}${a.pushed ? ' · phone notified' : ''}</div></div>
      ${a.acknowledged ? '<span class="note">handled</span>' : `<button class="small-btn" data-ack="${a.id}">Handled</button>`}
    </div>`).join('') : '<p class="note">No alerts.</p>';

  $('history').innerHTML = state.history.length ? `<table><tbody>${state.history.map((h) => `
    <tr><td class="note">${time(h.at)}</td><td><div class="ta"><b>${esc(h.ta)}</b></div><div class="note">${esc(h.en)} · heard “${esc(h.heard)}” · option ${h.rank}</div></td></tr>`).join('')}</tbody></table>` : '<p class="note">Nothing yet.</p>';

  $('signOut').classList.toggle('hidden', !state.pin);
  $('storageNote').classList.toggle('hidden', state.storage !== 'temporary');

  $('contacts').innerHTML = state.contacts.map((p, i) => `
    <tr><td>${esc(p.name)}</td><td class="ta">${esc(p.name_ta)}</td><td>${esc(p.relation)}</td>
    <td>${p.phoneFromServer
      ? `<span title="Set in FAMILY_PHONES on the server. Change it there.">${esc(p.phone)} 🔒</span>`
      : `<input data-phone="${i}" value="${esc(p.phone)}" placeholder="+91…" style="background:var(--panel-2);border:1px solid var(--line);color:var(--fg);border-radius:8px;padding:6px;width:140px">`}</td>
    <td>${esc((p.nicknames || []).join(', '))}</td><td><button class="small-btn danger" data-del-contact="${i}">Remove</button></td></tr>`).join('');

  $('learned').innerHTML = state.learned.length ? `<table><thead><tr><th>When he says</th><th>He means</th><th>Times</th></tr></thead><tbody>${state.learned.map((l) => `<tr><td class="ta">“${esc(l.word)}”</td><td>${esc(l.means)}</td><td>${l.times}</td></tr>`).join('')}</tbody></table>` : '<p class="note">Nothing learned yet. When he picks a sentence, Vaakku remembers which words he used for it.</p>';

  $('phrases').innerHTML = state.phrases.slice().reverse().map((p) => `
    <tr><td class="ta">${esc(p.ta)}</td><td>${esc(p.en)}</td><td class="note">${esc((p.keys || []).join(', '))}</td>
    <td>${p.custom ? `<button class="small-btn danger" data-del-phrase="${p.id}">Remove</button>` : ''}</td></tr>`).join('');

  const open = state.alerts.find((a) => !a.acknowledged);
  $('alertBanner').classList.toggle('hidden', !open);
  if (open) {
    $('alertText').innerHTML = `🚨 <span class="ta">${esc(open.ta)}</span> · ${esc(open.en)} · ${time(open.at)}`;
    $('ackBtn').dataset.ack = open.id;
    if (open.id !== lastAlertSeen) { lastAlertSeen = open.id; beep(); }
  }
}

function beep() {
  if (!soundOn) return;
  const ctx = new AudioContext(); const o = ctx.createOscillator(); const g = ctx.createGain();
  o.type = 'square'; g.gain.value = 0.15; o.connect(g); g.connect(ctx.destination);
  for (let t = 0; t < 2; t += 0.25) o.frequency.setValueAtTime(t % 0.5 < 0.25 ? 988 : 740, ctx.currentTime + t);
  o.start(); o.stop(ctx.currentTime + 2);
}

async function refresh() {
  try { state = await api('/api/state'); render(); } catch (e) { console.warn(e); }
}

async function saveContacts(list) { await api('/api/contacts', { contacts: list }, 'PUT'); await refresh(); }

function dictate(btn) {
  if (!SR) return alert('Voice typing needs Chrome.');
  const input = $(btn.dataset.for);
  const r = new SR();
  r.lang = btn.dataset.lang || 'ta-IN';
  r.interimResults = false;
  btn.classList.add('on');
  r.onresult = (e) => { const t = e.results[0][0].transcript; input.value = input.value ? `${input.value}, ${t}` : t; };
  r.onend = () => btn.classList.remove('on');
  r.onerror = () => btn.classList.remove('on');
  r.start();
}

document.addEventListener('click', async (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.classList.contains('dict')) return dictate(t);
  if (t.dataset.ack) { await api('/api/alerts/ack', { id: t.dataset.ack }); return refresh(); }
  if (t.dataset.delContact != null) { const list = state.contacts.filter((_, i) => i !== Number(t.dataset.delContact)); return saveContacts(list); }
  if (t.dataset.delPhrase) { await api(`/api/phrases?id=${encodeURIComponent(t.dataset.delPhrase)}`, null, 'DELETE'); return refresh(); }
});

document.addEventListener('change', (e) => {
  if (e.target.dataset.phone != null) {
    const list = state.contacts.map((c, i) => (i === Number(e.target.dataset.phone) ? { ...c, phone: e.target.value } : c));
    saveContacts(list);
  }
});

$('addContact').onclick = async () => {
  const name = $('cName').value.trim();
  if (!name) return alert('Enter a name');
  const contact = { name, name_ta: $('cNameTa').value.trim() || name, relation: $('cRel').value.trim(), phone: $('cPhone').value.trim(), nicknames: $('cNick').value };
  await saveContacts([...state.contacts, contact]);
  ['cName', 'cNameTa', 'cRel', 'cPhone', 'cNick'].forEach((id) => { $(id).value = ''; });
};

$('addPhrase').onclick = async () => {
  const ta = $('pTa').value.trim(), en = $('pEn').value.trim();
  if (!ta || !en) return alert('Enter the Tamil sentence and its English meaning');
  await api('/api/phrases', { ta, en, keys: $('pKeys').value });
  ['pTa', 'pEn', 'pKeys'].forEach((id) => { $(id).value = ''; });
  refresh();
};

$('soundBtn').onclick = () => { soundOn = true; $('soundBtn').textContent = '🔔 Alert sound on'; beep(); };
$('resetBtn').onclick = async () => { if (confirm('Reset all demo data?')) { await api('/api/reset', {}); refresh(); } };

refresh();
setInterval(refresh, 3000);
