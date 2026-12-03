# Inkling

A tutor for every subject that lives in your notebook.

The usual way to get AI help with homework is screenshot, AirDrop, upload, type out the question, repeat. Inkling cuts all of that. You write on the page like normal, drop in your worksheet, and when you get stuck you just say it out loud: *"how do I start the first one?"* It looks at what's on your screen, answers in a voice, and helps right there on the page.

It teaches any subject: maths, physics, chemistry, biology, English and other languages, history, geography, economics, computer science. It finishes a line of working in handwriting, corrects a sentence, circles a wrong date or an unbalanced equation, explains the idea behind the answer, or sketches an exact graph.

It listens in the background but stays quiet unless you're actually asking for help. Talk to your friend, mutter at the problem, read the question aloud; it won't butt in.

Inspired by the winning project at the tech.europe × Google DeepMind hackathon in Zurich.

## See it working

**Try it live: [inkling-ai-tutor.vercel.app](https://inkling-ai-tutor.vercel.app)**. Paste your own free Gemini key (or a Claude, OpenAI or other key) straight into the app; it stays on your device.

**[Watch the 70-second demo](demo/inkling-demo.mp4)** (with sound). Every answer in it is live output from Gemini, nothing staged.

| | |
|---|---|
| ![Asked out loud, it finishes the maths line in handwriting](demo/screenshots/01-maths-by-voice.png) | ![Check my work circles mistakes in English, chemistry and history](demo/screenshots/02-check-any-subject.png) |
| **Ask out loud** and it finishes the line, in handwriting | **Any subject**: grammar, an unbalanced equation and a wrong date, all circled |
| ![It explains why World War II ended in 1945](demo/screenshots/03-explains.png) | ![Study dashboard tracking Maths, English and History](demo/screenshots/04-dashboard.png) |
| **Ask why** and it explains the idea | **Study dashboard**: every subject you covered, logged automatically |
| ![A biology syllabus turned into a checklist](demo/screenshots/05-syllabus-checklist.png) | ![One tap on Photosynthesis gives a practice question](demo/screenshots/06-practice-question.png) |
| **Paste any syllabus** and get a topic checklist | **Study** any topic: an explanation and a practice question |

## What it does

- **Infinite notebook** with grid, lined, dotted or blank paper. Pen with real pressure on Apple Pencil, Surface Pen and Android styluses, plus highlighter, eraser, undo/redo, pan and pinch-zoom.
- **Palm rejection.** Once you've used a stylus, fingers only scroll and zoom.
- **Drop in your homework.** PDFs and images go straight onto the page (drag and drop, paste, or the import button). Write right on top of them.
- **Ask out loud.** Turn on the mic and it listens in the background, or hold the wave button to talk directly. You can also just type.
- **Every subject.** Grammar and spelling, chemical equations, dates and facts, essays, proofs: if it's on the page, it can check it and explain it.
- **Help on the page:**
  - *finishes your working* in handwriting, right after your `=` sign
  - *flags mistakes* with a red circle and a short note
  - *draws graphs* of whatever you're looking at
- **Lasso.** Circle part of the page (or drag a box with a mouse) to:
  - *ask about just that bit*, which gets a sharper answer and is cheaper
  - *check just that bit*
  - *move or delete* what you wrote
- **Check my work.** One tap and it reviews everything on the page.
- **Study dashboard** (the house icon):
  - *recently studied*: every time the tutor looks at your page it notes the subject and topic, so you get a record of what you covered and when, without filling anything in
  - *your syllabus*: paste it, or add the PDF or a photo. The AI turns it into a checklist of units and topics, tells you where to start, and ticks topics off as you work on them
  - *up next*: the next topics on your syllabus, or ones you haven't touched in a while
  - *day streak, this week, progress per subject*
  - **Study** on any topic opens a fresh page with that heading, explains the idea, and writes a practice question for you to try
- **Watch while I write** (optional). When you pause, it glances over and only says something if it's sure there's a mistake.
- **Pick how much help you get:**
  - *Nudge*: hints only, never the answer. This is the default.
  - *Guide*: one step at a time.
  - *Solve*: works it out when you ask.
- **Roast mode.** Optional, and it does exactly what it says.
- **Your choice of AI.** Google Gemini, Anthropic Claude, OpenAI, OpenRouter, Groq, xAI Grok and Mistral, or a model running on your own computer (Ollama, LM Studio, or anything OpenAI-compatible).
- **Multiple notebooks**, saved automatically on your device. Works offline (except the tutor itself).
- **Save as image.** On phones and tablets this opens the share sheet.
- Speaks whatever language you speak to it. Tap the speaker icon to hear the last answer again.

## Running it

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
cp .env.example .env.local     # optional: put a key in here
npm run dev
```

Open http://localhost:3000. That's it on Windows, macOS and Linux.

You need one AI to talk to. Pick it in **Settings → Which AI**, paste a key, and press **Test it**. The test shows the AI a tiny page with "7 × 8 =" on it, so you know straight away whether the key works and whether the model can actually see.

## Choosing an AI

| | Good for | Voice |
|---|---|---|
| **Google Gemini** (default) | Best at pointing at the exact spot on your page. Free tier. | Hears you directly |
| **Anthropic Claude** | Explaining the *why* really well | Needs transcription (see below) |
| **OpenAI** | GPT models | Uses OpenAI's own transcription |
| **OpenRouter** | One key for hundreds of models | Needs transcription |
| **Groq** | Very fast open models | Uses Groq's Whisper (very fast) |
| **xAI Grok**, **Mistral** | Their vision models | Need transcription |
| **Ollama / LM Studio** | Free, private, offline: runs on your own computer | Needs transcription |
| **Other** | Any OpenAI-compatible server: vLLM, LocalAI, Jan, a company gateway… | Needs transcription |

**Load models** fetches the provider's current list, because model names change every few months.

**Everyone uses their own key.** A key pasted into the app is saved only in that person's browser, on their own phone or laptop. It goes along with each request to this app's server, which passes it straight to the AI provider and never stores or logs it. Nobody else who opens the app can see or use it, and clearing the field removes it.

Keys in `.env.local` are for you, when you open the app on the same computer (`localhost`). They're never handed to other visitors, so a public deploy can't run up your bill. If you do want to pay for everyone (say, a class you run), set `SHARE_SERVER_KEYS=1`.

### Running a model on your own computer

1. Install [Ollama](https://ollama.com/download).
2. Get a model that can see images:
   ```bash
   ollama pull gemma3:12b
   ```
3. That's it. If you haven't added any API key, Inkling finds Ollama by itself, starts it if it's switched off, picks the biggest model that can see images and comfortably fits (under 10 GB), and loads it into memory so the first question isn't slow. You can still choose a different model in Settings, or type a model name there and press **Download**.

The page goes straight from your browser to Ollama. Nothing passes through Inkling's server, and nothing leaves your machine.

Be realistic about size. Small models (4B) are fast but sloppy at reading handwriting and placing marks. 12B and up is where it gets useful, and they need a decent GPU. On an RTX 5070 Ti, gemma3:12b answers in about 4 seconds once it's loaded. Cloud models are still noticeably better at this task.

If Inkling is running on a website instead of on your own computer, Ollama has to allow that site first. Set `OLLAMA_ORIGINS=https://your-site` and restart Ollama.

### Voice with models that can't hear

Only Gemini takes audio directly. With any other AI, Inkling first turns your speech into words. **Settings → Voice → Turning speech into words** picks how, and *Automatic* chooses the first one that works:

1. That provider's own transcription (OpenAI, Groq)
2. Gemini, if there's a Gemini key
3. Groq or OpenAI, if there's a key for either
4. Your browser's built-in speech recognition. It's free and works in Chrome, Edge and Safari, but not Firefox.

There's also **Local Whisper server**, for any OpenAI-compatible `/audio/transcriptions` server, such as speaches or LocalAI.

### About free tiers

Google's free tier currently allows roughly 20 requests per model per day. Inkling spreads requests across a few Flash models, so you get more than that. Background listening, though, sends one request every time it hears you finish a sentence, even when it decides not to answer. On a free key, hold-to-talk or typing makes the allowance last much longer.

## Using it on an iPad, iPhone or Android

Browsers only allow the microphone on **HTTPS** (or `localhost`). So for a tablet or phone you have two options:

1. **Deploy it (easiest).** Push this folder to GitHub, import it on [Vercel](https://vercel.com/new) (free), and deploy. Each person pastes their own key in the app. You get an HTTPS link that works on every device.
2. **Same Wi-Fi, no deploy.** Run `npm run dev:https` and open `https://<your-computer's-IP>:3000` on the tablet. You'll get a certificate warning because the certificate is self-signed. On iOS that means tapping through, and the mic may still refuse until you trust the certificate. Option 1 is less fiddly.

## Install it like an app

It's a Progressive Web App, so it installs from the browser with no app store involved:

| Device | How |
|---|---|
| iPad / iPhone | Safari → Share → **Add to Home Screen** |
| Android | Chrome → ⋮ → **Install app** |
| Windows | Edge or Chrome → install icon in the address bar |
| macOS | Safari → File → **Add to Dock** (or Chrome/Edge install icon) |
| Linux / ChromeOS | Chrome or Edge → install icon in the address bar |

Once installed it opens full screen in its own window, and your notebooks are there offline.

## How it works

```
pen + voice ──► canvas (Next.js / React) ──► /api/tutor ──► Gemini / Claude / OpenAI / …
                    │                                              │
                    └──► (local models: straight from the browser) │
                    ▲                                              │
                    └──────── writes, flags, graphs, speech ◄──────┘
```

- **The canvas** is a single `<canvas>` with a camera you can pan and zoom. Strokes are smoothed with [perfect-freehand](https://github.com/steveruizok/perfect-freehand). PDFs are rendered with [pdf.js](https://mozilla.github.io/pdf.js/).
- **Listening** happens on your device. A small voice detector waits until you've said something and then finished. Only that clip goes out, as a 16 kHz WAV, together with a snapshot of the part of the page you're looking at (or the part you lassoed).
- **The AI** gets the snapshot plus the clip or its transcript, and decides whether you were talking to it at all. If you were, it returns what to say plus a list of marks to put on the page. Each mark is anchored to ink that's already there ("right after this line"), because models are much better at pointing at existing writing than at guessing an empty spot. The app works out the exact position and handwriting size.
- **Models other than Gemini** get a faint 0–1000 ruler printed along the edges of the snapshot. It noticeably helps them place marks.
- **One set of instructions for every provider.** Gemini and Claude get the reply shape enforced with structured output. Everyone else gets it spelled out, and the app digs the JSON out of whatever comes back.
- **Claude** is called through Anthropic's official SDK. On models that support it, server-side refusal fallback is switched on, so if one model declines, a sibling model answers in the same call.
- **The voice** is your device's own text-to-speech, so it costs nothing and has no lag. You can pick the voice in Settings.
- **Graphs** are drawn locally with [math.js](https://mathjs.org), so they're exact, not a picture the model made up.

## Privacy

- Notebooks and your study record live in your browser (IndexedDB) and never leave your device. A syllabus you add is sent to the AI once, to read it.
- Audio is only sent when you've spoken, and only that clip.
- The snapshot is only what's on your screen (or the part you circled) at that moment.
- With a cloud AI, both go to that provider through this app's server and aren't stored anywhere by the app. With a local model they never leave your computer.

## Shortcuts

`P` pen · `H` highlighter · `E` eraser · `L` lasso · hold `Space` to pan · `M` mic on/off · `/` type a question · `Del` delete selection · `Esc` clear selection · `Ctrl/⌘ Z` undo · `Ctrl/⌘ ⇧ Z` redo · `Ctrl/⌘ +/-` zoom

## Troubleshooting

- **"The mic only works over HTTPS".** See [the iPad section](#using-it-on-an-ipad-iphone-or-android).
- **It never answers when I talk.** Check the status pill. It should say *Listening* and flicker to *Hearing you* while you speak. If it doesn't, raise the mic sensitivity in Settings. If it hears you but decides you weren't talking to it, the card shows *(not for me)*. Ask more directly, or hold the wave button, which always gets an answer.
- **It talks over itself / hears its own voice.** It mutes the mic while it's speaking. Headphones fix the rest.
- **"… is swamped" / "today's free quota".** Free tiers get overloaded at busy times. For Gemini, Inkling automatically falls back to other Flash models. If they're all busy, wait a minute or switch provider. The quota message means the daily free allowance is gone.
- **"Can't reach Ollama".** Inkling starts Ollama itself when it runs on the same computer. If that fails, open the Ollama app (or run `ollama serve`). If Inkling is on a website, see `OLLAMA_ORIGINS` above.
- **"… can't look at images".** That model is text-only. Pick a vision model (for Ollama: `gemma3`, `qwen2.5vl`, `llama3.2-vision`).
- **No voice on iPhone.** Turn off silent mode. iOS mutes web speech when the ringer switch is off.

## Tests

```bash
npm test
```

These cover the logic that's easy to get subtly wrong:
- the voice detector and WAV encoding
- mapping the model's positions back onto the page, and anchoring marks to existing ink
- validating the model's reply, and digging JSON out of chatty replies
- lasso and rectangle selection
- the study record: matching topics to your syllabus, re-reading a syllabus without losing progress, day streaks
- eraser hit-testing and graph placement and axis ranges
