// Vaakku suggestion engine.
// Input: a partial, slurred transcript ("thanni... maathirai").
// Output: ranked full sentences in Tamil + English, using the phrasebook,
// family names, time of day and what this user picked before.
// Emergencies are detected by fixed rules and never go through the AI.

const { tokenize, phoneticKey, similarity } = require('./text');

const MATCH_MIN = 0.7;       // token-to-keyword similarity needed to count
const EMERGENCY_MIN = 0.8;   // stricter, to avoid false alarms
const PAGE = 3;

const EMERGENCIES = [
  { id: 'chest', words: ['nenju', 'nenjil', 'நெஞ்சு', 'maarbu', 'chest', 'heart attack'], ta: 'நெஞ்சு வலி! உடனே உதவி தேவை!', en: 'Chest pain! I need help now!' },
  { id: 'breath', words: ['moochu', 'மூச்சு', 'swaasam', 'breath', 'breathe', 'saans'], ta: 'மூச்சு விட முடியல! உடனே உதவி!', en: "I can't breathe! Help now!" },
  { id: 'fall', words: ['vizhunthutten', 'vizhunthen', 'விழுந்துட்டேன்', 'விழுந்தேன்', 'fell', 'fallen'], ta: 'கீழே விழுந்துட்டேன்! உதவி!', en: 'I have fallen! Help!' },
  { id: 'help', words: ['kaappaathu', 'kaapathu', 'காப்பாத்து', 'help', 'udhavi', 'உதவி', 'bachao'], ta: 'உதவி! உடனே வாங்க!', en: 'Help! Come quickly!' },
].map((e) => ({ ...e, keys: e.words.flatMap((w) => tokenize(w).map((t) => t.key)) }));

const CHOICE_WORDS = [
  ['onnu', 'ondru', 'onru', 'one', 'first', 'mudhal', 'ek', '1', 'ஒன்னு', 'ஒன்று', 'முதல்'],
  ['rendu', 'irandu', 'two', 'second', 'do', '2', 'ரெண்டு', 'இரண்டு'],
  ['moonu', 'moondru', 'three', 'third', 'teen', '3', 'மூணு', 'மூன்று'],
].map((list) => new Set(list.map(phoneticKey)));
const YES_WORDS = new Set(['aama', 'aamaa', 'sari', 'yes', 'haan', 'ஆமா', 'ஆமாம்', 'சரி'].map(phoneticKey));
const MORE_WORDS = new Set(['illa', 'illai', 'venda', 'vendaam', 'vendam', 'no', 'nahi', 'vera', 'vere', 'next', 'more', 'இல்ல', 'இல்லை', 'வேண்டாம்', 'வேற'].map(phoneticKey));

const CONTACT_TEMPLATES = [
  { kind: 'call', keys: ['phone', 'call', 'koopidu', 'pesu', 'pesanum', 'போன்'], ta: (c) => `${c.dative_ta || c.name_ta + '-க்கு'} போன் போடு, பேசணும்`, en: (c) => `Call ${c.name}, I want to talk`, action: (c) => ({ type: 'call', contact: c.id }) },
  { kind: 'see', keys: ['paakkanum', 'paaru', 'vara', 'see', 'come', 'vaa'], ta: (c) => `${c.accusative_ta || c.name_ta + '-ஐ'} பார்க்கணும், வரச் சொல்லு`, en: (c) => `Please ask ${c.name} to come, I want to see them`, action: () => null },
  { kind: 'where', keys: ['enge', 'where', 'enga'], ta: (c) => `${c.name_ta} எங்கே?`, en: (c) => `Where is ${c.name}?`, action: () => null },
];

function timeSlot(d = new Date()) {
  const h = d.getHours();
  if (h >= 5 && h < 11) return 'morning';
  if (h >= 11 && h < 16) return 'afternoon';
  if (h >= 16 && h < 20) return 'evening';
  return 'night';
}

const keysOf = (words) => [...new Set((words || []).flatMap((w) => tokenize(w).map((t) => t.key)))];

// Best match of each spoken token against a keyword list. A token counts at most once.
function matchTokens(tokens, keys) {
  let score = 0;
  const hits = [];
  for (const t of tokens) {
    let best = 0;
    for (const k of keys) best = Math.max(best, similarity(t.key, k));
    if (best >= MATCH_MIN) { score += best * best * (t.weight || 1); hits.push(t.raw); }
  }
  return { score, hits };
}

function detectEmergency(tokens) {
  for (const e of EMERGENCIES) {
    for (const t of tokens) {
      if (e.keys.some((k) => similarity(t.key, k) >= EMERGENCY_MIN)) {
        return { id: e.id, ta: e.ta, en: e.en, trigger: t.raw };
      }
    }
  }
  return null;
}

// Sarvam writes a spoken number as a digit ("ஒன்னு" comes back as "1."), and tokenize() drops
// one-character tokens, so a bare digit or Tamil numeral is read straight from the transcript.
const DIGIT_CHOICE = { 1: 0, 2: 1, 3: 2, '௧': 0, '௨': 1, '௩': 2 };

// Used only while options are on screen: "onnu" (or "1") picks #1, "illa" asks for more.
function parseChoice(tokens, transcript = '') {
  const bare = String(transcript).normalize('NFC').replace(/[\s,.!?…।|"“”'‘’()\-_/]+/g, '');
  if (Object.hasOwn(DIGIT_CHOICE, bare)) return { type: 'pick', index: DIGIT_CHOICE[bare] };
  if (!tokens.length || tokens.length > 3) return null;
  for (const t of tokens) {
    for (let i = 0; i < CHOICE_WORDS.length; i++) {
      for (const k of CHOICE_WORDS[i]) {
        if (t.key === k || (k.length >= 4 && similarity(t.key, k) >= 0.85)) return { type: 'pick', index: i };
      }
    }
    if ([...MORE_WORDS].some((k) => t.key === k || (k.length >= 3 && similarity(t.key, k) >= 0.85))) return { type: 'more' };
    if (YES_WORDS.has(t.key)) return { type: 'pick', index: 0 };
  }
  return null;
}

function learnedBoost(data, tokens, id) {
  let boost = 0;
  for (const t of tokens) {
    const n = data.learned?.[t.key]?.[id] || 0;
    if (n) boost += Math.min(2.7, 1.5 + 0.3 * (n - 1));
    const r = data.rejected?.[t.key]?.[id] || 0;
    if (r) boost -= Math.min(0.6, 0.2 * r);
  }
  return boost;
}

function candidates(data) {
  const list = data.phrases.map((p) => ({
    id: p.id, ta: p.ta, en: p.en, action: p.action || null, times: p.times || [],
    keys: keysOf(p.keys), source: p.custom ? 'learned phrase' : 'phrasebook', category: p.category || 'custom',
  }));
  for (const c of data.contacts) {
    const nameKeys = keysOf([c.name, c.name_ta, ...(c.nicknames || [])]);
    for (const tpl of CONTACT_TEMPLATES) {
      list.push({
        id: `c:${c.id}:${tpl.kind}`, ta: tpl.ta(c), en: tpl.en(c), action: tpl.action(c),
        times: [], keys: keysOf(tpl.keys), nameKeys, contact: c.id, kind: tpl.kind, source: 'family', category: tpl.kind === 'call' ? 'call' : 'family',
      });
    }
  }
  return list;
}

function rank(data, { transcript, alternatives = [], now = new Date() }) {
  const tokens = tokenize(transcript);
  // Words heard only in the recogniser's other guesses count a little less.
  const seen = new Set(tokens.map((t) => t.key));
  for (const alt of alternatives) {
    for (const t of tokenize(alt)) if (!seen.has(t.key)) { seen.add(t.key); tokens.push({ ...t, weight: 0.8 }); }
  }
  const slot = timeSlot(now);
  const scored = candidates(data).map((c) => {
    let match = 0;
    let hits = [];
    if (c.nameKeys) {
      const name = matchTokens(tokens, c.nameKeys);
      if (name.score > 0) {
        const rest = matchTokens(tokens.filter((t) => !name.hits.includes(t.raw)), c.keys);
        match = name.score * 1.2 + rest.score * 0.8 + (c.kind === 'call' ? 0.15 : 0);
        hits = [...name.hits, ...rest.hits];
      }
    } else {
      const m = matchTokens(tokens, c.keys);
      match = m.score;
      hits = m.hits;
    }
    const learned = learnedBoost(data, tokens, c.id);
    const timeBonus = match > 0 && c.times.includes(slot) ? 0.25 : 0;
    const usage = Math.min(0.2, 0.02 * (data.usage?.[c.id] || 0));
    // Fillers (no match) are still offered after "illa": calling family first.
    const filler = c.kind === 'call' ? 0.06 : c.contact ? 0 : 0.01 + (c.times.includes(slot) ? 0.02 : 0);
    const score = match + learned + timeBonus + usage + filler;
    const why = [];
    if (hits.length) why.push(`heard: ${hits.join(', ')}`);
    if (learned > 0) why.push('learned from your past picks');
    if (timeBonus) why.push(`fits the ${slot}`);
    return { id: c.id, ta: c.ta, en: c.en, action: c.action, source: c.source, category: c.category, score: +score.toFixed(3), matched: match > 0 || learned > 0, why: why.join(' · ') };
  });
  scored.sort((a, b) => b.score - a.score);
  return { tokens, slot, ranked: scored.slice(0, PAGE * 4) };
}

function learn(data, tokens, id) {
  data.learned = data.learned || {};
  data.usage = data.usage || {};
  for (const t of tokens) {
    data.learned[t.key] = data.learned[t.key] || {};
    data.learned[t.key][id] = (data.learned[t.key][id] || 0) + 1;
  }
  data.usage[id] = (data.usage[id] || 0) + 1;
}

function reject(data, tokens, ids) {
  data.rejected = data.rejected || {};
  for (const t of tokens) {
    data.rejected[t.key] = data.rejected[t.key] || {};
    for (const id of ids) data.rejected[t.key][id] = (data.rejected[t.key][id] || 0) + 1;
  }
}

module.exports = { rank, detectEmergency, parseChoice, learn, reject, timeSlot, tokenize, PAGE, EMERGENCIES };
