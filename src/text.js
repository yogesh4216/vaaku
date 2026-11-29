// Text utilities: Tamil-script transliteration, phonetic keys and fuzzy similarity.
// Speech recognisers return Tamil script, Tanglish (roman) or a mix. We map
// everything to one rough phonetic key so "தண்ணி", "thanni" and "tanni" match.

const VOWELS = { 'அ': 'a', 'ஆ': 'aa', 'இ': 'i', 'ஈ': 'ii', 'உ': 'u', 'ஊ': 'uu', 'எ': 'e', 'ஏ': 'e', 'ஐ': 'ai', 'ஒ': 'o', 'ஓ': 'o', 'ஔ': 'au' };
const CONSONANTS = { 'க': 'k', 'ங': 'ng', 'ச': 'ch', 'ஞ': 'ny', 'ட': 't', 'ண': 'n', 'த': 'th', 'ந': 'n', 'ப': 'p', 'ம': 'm', 'ய': 'y', 'ர': 'r', 'ல': 'l', 'வ': 'v', 'ழ': 'zh', 'ள': 'l', 'ற': 'r', 'ன': 'n', 'ஜ': 'j', 'ஷ': 'sh', 'ஸ': 's', 'ஹ': 'h' };
const SIGNS = { 'ா': 'aa', 'ி': 'i', 'ீ': 'ii', 'ு': 'u', 'ூ': 'uu', 'ெ': 'e', 'ே': 'e', 'ை': 'ai', 'ொ': 'o', 'ோ': 'o', 'ௌ': 'au', 'ௗ': 'u' };
const PULLI = '்';

function translitTamil(input) {
  const chars = [...String(input).normalize('NFC')];
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (VOWELS[c]) { out += VOWELS[c]; continue; }
    if (CONSONANTS[c]) {
      out += CONSONANTS[c];
      const next = chars[i + 1];
      if (next === PULLI) { i++; }
      else if (SIGNS[next]) { out += SIGNS[next]; i++; }
      else { out += 'a'; }
      continue;
    }
    if (SIGNS[c]) { out += SIGNS[c]; continue; }
    if (c === PULLI) continue;
    if (c === 'ஃ') { out += 'f'; continue; }
    out += c;
  }
  return out;
}

// Tamil long e/o are written as single e/o, so a roman "oo" can mean long u (moonu = மூணு).
// Order matters: digraphs first, then single letters, then vowel length.
const RULES = [
  ['zh', 'l'], ['ksh', 'ks'], ['sh', 's'], ['ch', 's'], ['ny', 'n'], ['ng', 'n'],
  ['th', 't'], ['dh', 't'], ['ph', 'p'], ['bh', 'p'], ['gh', 'k'], ['kh', 'k'], ['jh', 's'],
  ['d', 't'], ['b', 'p'], ['g', 'k'], ['j', 's'], ['w', 'v'], ['f', 'p'], ['z', 's'],
  ['q', 'k'], ['x', 'ks'], ['c', 'k'], ['h', ''],
  ['aa', 'a'], ['ee', 'i'], ['ii', 'i'], ['oo', 'u'], ['uu', 'u'],
];

function phoneticKey(word) {
  let s = translitTamil(word).toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const [from, to] of RULES) s = s.split(from).join(to);
  return s.replace(/(.)\1+/g, '$1');
}

const STOP = new Set(['um', 'uh', 'ah', 'am', 'mm', 'hm', 'a', 'e', 'o', 'enaku', 'ena', 'nan', 'the', 'to', 'i', 'me', 'my', 'please']);

function tokenize(text) {
  return String(text || '')
    .normalize('NFC')
    .toLowerCase()
    .split(/[\s,.!?…।|"“”'‘’()\-_/]+/)
    .filter(Boolean)
    .map((raw) => ({ raw, key: phoneticKey(raw) }))
    .filter((t) => t.key.length >= 2 && !STOP.has(t.key));
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

// Similarity in [0,1]. Partial (slurred, cut-off) words often keep their start,
// so a shared prefix of 3+ letters scores high even when lengths differ.
function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const mx = Math.max(a.length, b.length);
  const mn = Math.min(a.length, b.length);
  let s = 1 - levenshtein(a, b) / mx;
  if (mn >= 3 && (a.startsWith(b) || b.startsWith(a))) s = Math.max(s, 0.7 + 0.3 * (mn / mx));
  return s;
}

module.exports = { translitTamil, phoneticKey, tokenize, similarity, levenshtein };
