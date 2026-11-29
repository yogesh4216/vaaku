// Optional AI step. The rule engine always runs first; the language model
// re-ranks and can write a new sentence when nothing in the phrasebook fits.
// If the model is slow or fails, the rule-based list is used as is.

const { chatJSON } = require('./providers');

const SYSTEM = `You help an elderly Tamil speaker with slurred speech after a stroke (dysarthria) say what he means.
You get a partial, broken transcript (Tamil script, Tanglish or a few cut-off words) and context.
Guess the 3 to 5 most likely things he wants to say, most likely first.
Rules:
- Each suggestion is one short first-person sentence he would say to family, in colloquial spoken Tamil (Tamil script), with an English translation.
- Use a phrasebook id when one fits; otherwise write a new sentence and set phrase_id to null.
- If he wants to call a family member, set contact_id to their id and call to true.
- Never give medical advice. Do not invent names that are not in the family list.
Reply with JSON only: {"suggestions":[{"ta":"...","en":"...","phrase_id":null,"contact_id":null,"call":false}]}`;

async function aiSuggest(data, { transcript, alternatives, slot, ruleRanked }) {
  const user = JSON.stringify({
    transcript,
    other_hearings: alternatives,
    time_of_day: slot,
    family: data.contacts.map((c) => ({ id: c.id, name: c.name, relation: c.relation })),
    phrasebook: data.phrases.map((p) => ({ id: p.id, en: p.en })),
    recent_choices: (data.history || []).slice(-5).map((h) => h.en),
    rule_based_guesses: ruleRanked.slice(0, 5).map((r) => r.en),
  });
  const out = await chatJSON(SYSTEM, user);
  const list = Array.isArray(out?.suggestions) ? out.suggestions : [];
  return list
    .filter((s) => s && typeof s.ta === 'string' && typeof s.en === 'string' && s.ta.trim() && s.en.trim())
    .slice(0, 5);
}

// Merge AI suggestions into the rule-based ranking.
// Strongly learned picks stay on top: the user taught us those.
function merge(ruleRanked, ai, data) {
  const byId = new Map(ruleRanked.map((r) => [r.id, r]));
  const learnedTop = ruleRanked.filter((r) => r.why.includes('learned') && r.score >= 1.5);
  const out = [...learnedTop];
  const seen = new Set(out.map((r) => r.id));
  const add = (item) => { if (!seen.has(item.id)) { seen.add(item.id); out.push(item); } };
  for (const s of ai) {
    let id = null;
    if (s.contact_id && s.call && data.contacts.some((c) => c.id === s.contact_id)) id = `c:${s.contact_id}:call`;
    else if (s.phrase_id && data.phrases.some((p) => p.id === s.phrase_id)) id = s.phrase_id;
    const known = id && (byId.get(id) || null);
    if (known) add({ ...known, source: known.source === 'family' ? 'AI + family' : 'AI + phrasebook', why: known.why ? `${known.why} · AI pick` : 'AI pick' });
    else add({ id: `ai:${Buffer.from(s.en).toString('base64url').slice(0, 16)}`, ta: s.ta.trim(), en: s.en.trim(), action: null, source: 'AI (new sentence)', score: 0, matched: true, why: 'AI guess from context', fresh: true });
  }
  for (const r of ruleRanked) add(r);
  return out.slice(0, 12);
}

module.exports = { aiSuggest, merge };
