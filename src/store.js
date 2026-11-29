// Tiny JSON-file store. data/store.json is created from data/seed.json on first run
// and is git-ignored, so each install keeps its own profile and learning.

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'data');
const SEED = path.join(DIR, 'seed.json');
const FILE = process.env.VAAKKU_STORE || path.join(DIR, 'store.json');

function fresh() {
  const seed = JSON.parse(fs.readFileSync(SEED, 'utf8'));
  return { ...seed, learned: {}, rejected: {}, usage: {}, history: [], alerts: [], attempts: [] };
}

let data;
let timer = null;

function load() {
  try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { data = fresh(); save(true); }
  return data;
}

function save(now = false) {
  const write = () => {
    timer = null;
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, FILE);
  };
  if (now) return write();
  if (!timer) timer = setTimeout(write, 300);
}

function reset() { data = fresh(); save(true); return data; }
function get() { return data || load(); }

module.exports = { get, save, reset, load };
