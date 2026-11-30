# Vaakku (வாக்கு)

**Broken speech in. A full sentence out, spoken aloud in Tamil.**

▶ **Demo video (2:56):** [youtu.be/J_v0Lpa0E7k](https://youtu.be/J_v0Lpa0E7k) (also in this repo: [demo/vaakku-demo.mp4](demo/vaakku-demo.mp4))
🌐 **Try it live:** [vaakku-kscd.onrender.com](https://vaakku-kscd.onrender.com) (patient screen) · [/caregiver](https://vaakku-kscd.onrender.com/caregiver) (caregiver page)

Built for **Scaler × Wispr Flow: Build for Bharat 2026**, theme *Everyday access for all*, by **Team Symbiotes**.

---

## The problem

After a stroke, or with Parkinson's, ALS or cerebral palsy, many people know exactly what they want to say, but their speech comes out slurred and broken, and the people around them can't understand it. Today many of them point at a letter board, one letter at a time, while their family guesses.

## What Vaakku does

Murugan (our simulated user) manages a few broken words, such as *"thanni… maathirai…"*. Vaakku shows three full Tamil sentences, like **"மாத்திரை போட தண்ணி வேணும்"** *(I need water to take my tablet)*. He picks one by voice ("onnu", "rendu", "moonu"), and the phone speaks it aloud in Tamil.

1. **Speak.** Tap anywhere on the screen (or the big mic) and say a few words in Tamil, Tanglish or broken English.
2. **See 3 full sentences.** Vaakku shows its best guesses in Tamil with English below, plus exactly what it heard and how long it took.
3. **Pick by voice, no second tap.** As soon as the options appear, the mic listens by itself. Say *ஒன்னு / ரெண்டு / மூணு* (or "1 / 2 / 3"), or *இல்ல* ("no") for three more.
4. **Spoken aloud.** The chosen sentence is spoken in Tamil. If it's a call ("Priya… phone") and her number is saved, the phone dials her.
5. **It learns.** Say *"kanna"* (his pet name for his grandson) and pick "Call Karthik" once: next time, "kanna" puts Karthik first.
6. **Emergency rule, no AI.** Words like *"nenju… vali"* (chest pain), *"moochu"* (breath) or *"vizhunthutten"* (I fell) skip the suggestions: a siren, a spoken alert, and an alert on the caregiver page.

## Built for weak or shaky hands

- **One tap at most.** Choosing, "show more" and confirming are all done by voice.
- **Tap anywhere.** Any empty spot on the screen starts the mic, so there is nothing to aim at.
- **Tremor-safe taps.** A tap within 1 second of the previous one is ignored, so a shaky double tap counts once and can't hit a button that just appeared (like "Cancel" on the emergency screen). SOS always works.
- **Switches and keyboards.** `Space` starts the mic, so a Bluetooth accessibility switch that sends Space works. `1` `2` `3` pick, `N` shows more, `Esc` closes.
- **High contrast and calm motion.** Thick outlines and black on bright colours, all text at WCAG AA contrast, colour-coded topics (medicine, food, pain, family…) with icons, and animations off when the phone asks for reduced motion.

## The caregiver page

`/caregiver` shows what he said today, emergency alerts (with an optional alert sound), the words Vaakku has learned, the family list (names, nicknames and phone numbers, which can be filled in by voice), the phrasebook, and accuracy stats counted only from real spoken tries.

## Run it (no keys, no `.env` needed)

**With Docker, one command:**

```bash
git clone https://github.com/yogesh4216/vaaku.git && cd vaaku
docker compose up --build
```

**Or with Node 18+** (there are no dependencies to install):

```bash
git clone https://github.com/yogesh4216/vaaku.git && cd vaaku
node server.js
```

Open **http://localhost:3000** in **Chrome** (patient screen) and **http://localhost:3000/caregiver**. Chrome allows the mic on `localhost`, so voice works straight away.

Without keys, Vaakku uses Chrome's own Tamil speech recognition (`ta-IN`), the device's Tamil voice and the on-device rules engine. No mic? Use the sample buttons or "⌨ Type" to try the full flow.

### Optional keys (`.env`, see `.env.example`; never commit `.env`)

Copy `.env.example` to `.env` and fill in what you have; both `node server.js` and `docker compose` read it. Nothing is required.

| Key | Turns on |
| --- | --- |
| `SARVAM_API_KEY` | Sarvam `saaras:v4` speech-to-text, biased towards family names and phrasebook words; `bulbul:v3` Tamil voice; AI re-ranking with `sarvam-105b-conversations` |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Any OpenAI-compatible model for the AI step instead |
| `NTFY_TOPIC` | Free push alerts to the caregiver's phone through the [ntfy](https://ntfy.sh) app |

If the AI step is slow (over 4 s) or fails, Vaakku falls back to the rules engine, so it never stalls.

## Deploy (for use on a phone)

Phones only allow the mic on `https`, so deploy it to any Node host. On **Render**: New Web Service → this repo → build command `npm install` → start command `node server.js` → instance type Free (or paid, to keep data). Pushing new code doesn't redeploy by itself: use **Manual Deploy → Deploy latest commit**.

Before real phone numbers go online, set these on the host (not in the repo):

| Variable | What it does |
| --- | --- |
| `VAAKKU_PIN` | Both screens and the API ask for this PIN once per device (at least 6 characters). Changing it signs every device out; `/logout` signs out one device. Wrong PINs are rate-limited. |
| `FAMILY_PHONES` | Phone numbers that survive restarts, e.g. `Priya=+919800000000, Karthik=+919800000001`. They show a 🔒 on the caregiver page. |
| `VAAKKU_STORE` | Path for the data file on a persistent disk, to keep learned words, history and stats across restarts. |

Render's free plan sleeps after 15 minutes idle (the first visit then takes about 50 seconds) and wipes `data/store.json` on every restart.

## How it works

```
mic ─▶ speech-to-text ─▶ phonetic matching ─▶ context ─────────────▶ (optional) LLM ─▶ 3 sentences ─▶ Tamil voice
       (Chrome or        Tamil script and      phrasebook, family     re-ranks / writes
        Sarvam)          Tanglish → one        names, time of day,    a new sentence
                         phonetic key          his past picks
                 └─▶ emergency rule (fixed words, runs first, never goes through AI)
```

- **Phonetic matching** (`src/text.js`). Tamil script is transliterated, then spellings are folded into one rough sound key, so *தண்ணி*, *thanni* and *tanni* all match. A cut-off word keeps its start (*mathi…* → *maathirai*).
- **Ranking** (`src/engine.js`). Spoken words are matched against each phrase's keywords and family names. The score adds time of day (morning tablets at 8 am) and his past picks for the same words; rejected options move down. A pick he made before stays above the AI's guesses.
- **Voice choices** (`src/engine.js`). While options are on screen, "onnu / rendu / moonu", "1 / 2 / 3" (Sarvam writes spoken numbers as digits) and Tamil numerals pick an option; "illa" shows three more.
- **AI step** (`src/ai.js`, optional). The LLM sees the transcript, the rule-based guesses, the phrasebook and the family list. It re-ranks, or writes a new sentence; a new sentence he picks is saved to his phrasebook.
- **Emergency rule.** A fixed word list, checked before anything else; never sent through AI.

## Measuring accuracy

- **`npm run eval`** checks the engine offline: 28 *simulated* slurred transcripts written by the team, 6 emergency checks (including no false alarms), 12 voice-choice checks, and the "kanna → Karthik" learning test. The team wrote the test set alongside the engine, so treat it as a smoke test, not an accuracy figure.
- **Real numbers** come from the caregiver page: every spoken try followed by a pick counts (right on the 1st option, in the top 3, and time from end of speech to options). Typed and sample tries are excluded.
- **Early test (demo video):** 4 spoken tries and 3 picks by a team member imitating slurred speech: the right sentence was in the top 3 for 67%, about 1.1 s after he stopped speaking. Simulated speakers, not clinical data.

## Honest limits

- The demo profile (Murugan) and all test speech are **simulated**. We have not yet tested with people with dysarthria; clinical validation with speech therapists is the next step.
- Speech recognisers are trained on typical speech and will often mishear dysarthric speech. That is why Vaakku shows its guesses, lets the user correct by voice, and learns.
- Vaakku is a communication aid, **not a medical device**. The emergency rule alerts the caregiver; it does not call emergency services.
- Data stays on the server you run (`data/store.json`). Audio goes to Sarvam only when a Sarvam key is set.
- Without `VAAKKU_PIN`, anyone with the link can open both screens, including family phone numbers.

## Project layout

```
server.js            zero-dependency HTTP server and API (PIN, family phones, alerts)
src/text.js          Tamil transliteration, phonetic keys, fuzzy similarity
src/engine.js        ranking, learning, emergency rule, voice choices
src/ai.js            optional LLM re-ranking and merge
src/providers.js     Sarvam speech-to-text and voice, OpenAI-compatible LLM, ntfy alerts
src/store.js         JSON file store (data/store.json, created from data/seed.json)
data/seed.json       the simulated demo profile, family and phrasebook
public/              patient screen, caregiver page, PIN screen, styles, Tamil font, icon
eval/                simulated test set and runner (npm run eval)
demo/                the submission demo video
Dockerfile           Node 22 image; no install step, no keys
docker-compose.yml   docker compose up --build → http://localhost:3000
```

## Team and licence

Team Symbiotes · Scaler × Wispr Flow: Build for Bharat 2026.

MIT licence. Noto Sans Tamil font under the SIL Open Font License (`public/fonts/OFL.txt`).
