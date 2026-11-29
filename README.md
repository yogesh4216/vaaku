# Vaakku (வாக்கு)

**Broken speech in. A full sentence out, spoken aloud in Tamil.**

**Try it live:** [vaakku-kscd.onrender.com](https://vaakku-kscd.onrender.com) (patient screen) · [/caregiver](https://vaakku-kscd.onrender.com/caregiver) (caregiver page). Open it in Chrome on an Android phone and allow the mic. It runs on Render's free plan, so the first visit after a quiet spell takes about 50 seconds to wake up, and demo data resets when it sleeps. No mic? Use the sample buttons or "⌨ Type".

After a stroke, or with Parkinson's, ALS or cerebral palsy, many people know exactly what they want to say but can't say it clearly. Today they point at letter boards one letter at a time while their family guesses.

With Vaakku they say a few slurred, partial words, such as *"thanni… maathirai…"*. Vaakku offers three full sentences, like *"மாத்திரை போட தண்ணி வேணும்" (I need water to take my tablet)*. They pick one by voice ("onnu", "rendu", "moonu"), and the phone speaks it aloud.

Built for **Scaler × Wispr Flow: Build for Bharat 2026**, theme *Everyday access for all*, by Team Symbiotes.

## The core flow

1. **Speak.** Tap anywhere on the screen (or the big mic) and say a few words in Tamil, Tanglish or broken English. Taps are tremor-safe: any tap within 1 second of the last one is ignored, so a shaky double tap counts once and can't hit a button that just appeared. A Bluetooth accessibility switch that sends Space works too.
2. **See 3 sentences.** Vaakku shows its 3 best guesses as full Tamil sentences with English below, and shows exactly what it heard.
3. **Pick by voice, no second tap.** The mic starts listening again by itself as soon as the options appear, so he taps only once. Say *ஒன்னு / ரெண்டு / மூணு*, or *இல்ல* ("no") for three more. It listens for up to 30 seconds, stops the moment he picks, and gives up after three rounds of hearing something that isn't a choice (a TV, other people talking). Typed and sample tries don't turn this on.
4. **Spoken aloud.** The chosen sentence is spoken in Tamil. If it is a call ("Priya… phone") and her number is saved, the phone dials Priya.
5. **It learns.** When he picks *"Call Karthik"* after saying *"kanna"* (a pet name the phrasebook didn't know), *kanna* ranks Karthik first next time.
6. **Emergency rule, no AI.** Words like *"nenju… vali"* (chest pain), *"moochu"* (breath) or *"vizhunthutten"* (I fell) skip the suggestions. Vaakku sounds a siren, speaks an alert, and notifies the caregiver.

## Run it (no keys needed)

```bash
git clone <this repo> && cd vaakku
node server.js          # Node 18+; there are no dependencies to install
```

Open **http://localhost:3000** in **Chrome** (patient screen) and **http://localhost:3000/caregiver** (caregiver page).

Without any keys, Vaakku uses Chrome's built-in speech recognition (Tamil, `ta-IN`), the device's Tamil voice and the on-device rules engine. No mic? Use the sample buttons, or "⌨ Type", to try the full flow.

**On a phone:** browsers only allow the mic on `https` or `localhost`. Deploy it (any Node host, e.g. Render: build command none, start `node server.js`), or open a tunnel such as `npx localtunnel --port 3000`.

### Before real phone numbers go online

A deployed Vaakku is open to anyone who has the link, and Render's free plan wipes `data/store.json` every time the service restarts (including after 15 minutes idle). Set these as environment variables on the host, not in the repo:

| Variable | What it does |
| --- | --- |
| `VAAKKU_PIN` | Both screens and the API ask for this PIN once per device. Use at least 6 characters. Changing it signs every device out; `/logout` signs out one device. |
| `FAMILY_PHONES` | Phone numbers that survive restarts, e.g. `Priya=+919800000000, Karthik=+919800000001`. Names match the family list or a nickname; a new name is added to the list. These show a 🔒 on the caregiver page and can only be changed on the server. |
| `VAAKKU_STORE` | Path for the data file, e.g. on a mounted disk, to keep learned words, history and stats across restarts. |

Without a persistent disk, learned words, today's log, accuracy stats and anything typed on the caregiver page reset on restart. Record your accuracy tests on a laptop (`http://localhost:3000` in Chrome) or in one sitting.

### Optional keys (`.env`, see `.env.example`)

| Key | Turns on |
| --- | --- |
| `SARVAM_API_KEY` | Sarvam `saaras:v4` speech-to-text, which is biased towards family names and phrasebook words via `keyterms`. Also `bulbul:v3` Tamil voice, and AI re-ranking with `sarvam-105b-conversations` |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Any OpenAI-compatible model for the AI step instead |
| `NTFY_TOPIC` | Free push alerts to the caregiver's phone through the [ntfy](https://ntfy.sh) app |

If the AI is slow (over 4 s) or fails, Vaakku falls back to the rules engine, so the demo never stalls.

## How it works

```
mic ─▶ speech-to-text ─▶ phonetic matching ─▶ context ─────────────▶ (optional) LLM ─▶ 3 sentences ─▶ Tamil voice
       (Chrome or        Tamil script and      phrasebook, family     re-ranks / writes
        Sarvam)          Tanglish → one        names, time of day,    a new sentence
                         phonetic key          his past picks
                 └─▶ emergency rule (fixed words, runs first, never goes through AI)
```

- **Phonetic matching** (`src/text.js`). Tamil script is transliterated, then spellings are folded into one rough sound key, so *தண்ணி*, *thanni* and *tanni* all match. A cut-off word keeps its start (*mathi…* → *maathirai*), so a shared prefix scores high.
- **Ranking** (`src/engine.js`). Spoken words are matched against each phrase's keywords and family names. The score adds time of day (morning tablets at 8 am) and what he picked before for the same words. Rejected options are pushed down.
- **AI step** (`src/ai.js`, optional). The LLM sees the transcript, the rule-based guesses, the phrasebook and family list. It re-ranks, or writes a new sentence; a new sentence he picks is saved to his phrasebook.
- **Caregiver page.** Family names (fillable by voice), phrasebook, learned words, today's log, alerts and accuracy stats.

## Measuring accuracy

- **`npm run eval`** runs the engine on `eval/testset.json`. These are 28 *simulated* slurred transcripts written by the team, plus 6 emergency checks. **They are not patient recordings**, and the team wrote them alongside the engine, so read the score as a smoke test, not a real accuracy figure.
- **Real numbers** come from the caregiver page. Every spoken attempt followed by a pick is counted: right on the 1st option, right in the top 3, and time from end of speech to options. Typed and sample inputs are excluded.

To fill the pitch-deck table, record your test sessions by voice and read the numbers off the caregiver page.

## Honest limits

- The demo profile (Murugan Thatha) and the test utterances are **simulated**. We have not yet tested with people with dysarthria.
- Speech recognisers are trained on typical speech. On dysarthric speech they will often mishear, which is why Vaakku shows its guesses, lets the user correct by voice, and learns. Clinical validation with a speech therapist is the next step.
- Vaakku is a communication aid, **not a medical device**. The emergency rule alerts the caregiver; it does not call emergency services.
- Data stays on the server you run (`data/store.json`). Audio goes to Sarvam only when a Sarvam key is set.
- Without `VAAKKU_PIN`, anyone with the link can open both screens, including family phone numbers.

## Project layout

```
server.js            zero-dependency HTTP server and API
src/text.js          Tamil transliteration, phonetic keys, fuzzy similarity
src/engine.js        ranking, learning, emergency rule, voice choice ("onnu", "illa")
src/ai.js            optional LLM re-ranking and merge
src/providers.js     Sarvam STT/TTS, OpenAI-compatible LLM, ntfy alerts
src/store.js         JSON file store (data/store.json, created from data/seed.json)
public/              patient screen (index.html, app.js), caregiver page, PIN screen, styles, font
eval/                simulated test set and runner
```

## Keyboard shortcuts (for recording demos)

`Space` mic · `1` `2` `3` pick · `N` more options · `Esc` close

## License

MIT. Noto Sans Tamil font under the SIL Open Font License.
