// Offline accuracy check of the suggestion engine (no mic, no API keys).
// Usage: node eval/run.js [path/to/testset.json]
const fs = require('fs');
const path = require('path');
const engine = require('../src/engine');

const file = process.argv[2] || path.join(__dirname, 'testset.json');
const set = JSON.parse(fs.readFileSync(file, 'utf8'));
const seed = () => ({ ...JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'seed.json'), 'utf8')), learned: {}, rejected: {}, usage: {} });

let top1 = 0, top3 = 0;
const times = [];
const misses = [];
for (const item of set.items) {
  const data = seed();
  const t0 = process.hrtime.bigint();
  const { ranked } = engine.rank(data, { transcript: item.heard, now: new Date(2026, 0, 1, item.hour ?? 12) });
  times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  const pos = ranked.findIndex((r) => r.id === item.expect);
  if (pos === 0) top1++;
  if (pos >= 0 && pos < 3) top3++;
  if (pos !== 0) misses.push(`  "${item.heard}" → wanted ${item.expect}, got #${pos < 0 ? '–' : pos + 1}; first was "${ranked[0]?.en}"`);
}

let emOk = 0;
for (const e of set.emergencies || []) {
  const hit = engine.detectEmergency(engine.tokenize(e.heard));
  if ((hit?.id || null) === e.expect) emOk++; else misses.push(`  emergency "${e.heard}" → wanted ${e.expect}, got ${hit?.id || null}`);
}

// Learning: a word the phrasebook does not know ("kanna" for grandson Karthik).
const data = seed();
const before = engine.rank(data, { transcript: 'kanna', now: new Date(2026, 0, 1, 9) });
const posBefore = before.ranked.findIndex((r) => r.id === 'c:karthik:call') + 1;
engine.learn(data, before.tokens, 'c:karthik:call');
const after = engine.rank(data, { transcript: 'kanna', now: new Date(2026, 0, 1, 9) });
const posAfter = after.ranked.findIndex((r) => r.id === 'c:karthik:call') + 1;

// Picking by voice while options are on screen. Sarvam returns spoken numbers as digits ("1.").
const CHOICES = [['onnu', 'pick', 0], ['ஒன்னு', 'pick', 0], ['1.', 'pick', 0], ['1', 'pick', 0], ['rendu', 'pick', 1], ['2.', 'pick', 1],
  ['௨', 'pick', 1], ['moonu', 'pick', 2], ['3', 'pick', 2], ['illa', 'more', null], ['இல்ல.', 'more', null], ['thanni maathirai', null, null]];
let choiceOk = 0;
for (const [said, type, index] of CHOICES) {
  const c = engine.parseChoice(engine.tokenize(said), said);
  if ((c?.type ?? null) === type && (type !== 'pick' || c.index === index)) choiceOk++;
  else misses.push(`  choice "${said}" → wanted ${type}${type === 'pick' ? ` #${index + 1}` : ''}, got ${c ? `${c.type}${c.type === 'pick' ? ` #${c.index + 1}` : ''}` : 'nothing'}`);
}

const n = set.items.length;
const pct = (x) => `${Math.round((100 * x) / n)}%`;
console.log(`Vaakku engine eval: ${n} simulated utterances (${path.basename(file)})`);
console.log(`  right sentence first:   ${top1}/${n} (${pct(top1)})`);
console.log(`  right sentence in top 3: ${top3}/${n} (${pct(top3)})`);
console.log(`  emergency rule:         ${emOk}/${(set.emergencies || []).length} correct (incl. no false alarms)`);
console.log(`  voice choices:          ${choiceOk}/${CHOICES.length} understood ("onnu", "1.", "illa"…)`);
console.log(`  engine time:            ${(times.reduce((a, b) => a + b, 0) / n).toFixed(1)} ms average`);
console.log(`  learning "kanna" → Call Karthik: option #${posBefore} before one pick, #${posAfter} after`);
if (misses.length) console.log(`Not first:\n${misses.join('\n')}`);
