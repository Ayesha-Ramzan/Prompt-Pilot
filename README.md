# PromptPilot

A local-first prompt and research assistant. Turn a rough idea into a clear, copy-ready prompt, write text, search the web with sources, and compare models side by side, using free hosted models.

It runs on your own computer, uses only Python's standard library and plain JavaScript, and has no build step.

## Demo video

https://github.com/user-attachments/assets/d47a6807-2ab7-407e-9710-d42f6edf7575

A short tour of the prompt builder, web research with sources, Prompt Studio, the guided tour, private settings, and the phone layout.

## Quick start

Requires Python 3.10 or newer. There is nothing to install.

```bash
git clone https://github.com/Ayesha-Ramzan/Prompt-Pilot.git
cd Prompt-Pilot
python3 app.py --connect openrouter
```

Paste your API key in the terminal when asked. Nothing is shown while you type. Then open <http://127.0.0.1:8765>.

### Why keys are entered in the terminal, not the browser

A key typed into a web page can be read by browser extensions and injected scripts. In the terminal it stays out of the page, the browser storage, and your shell history. PromptPilot's browser interface has no key field at all. **Settings** only shows which provider is connected and the command to run.

- Use `--connect` with `openrouter`, `google`, `groq`, or `custom`. Repeat it to connect several: `python3 app.py --connect openrouter --connect groq`.
- The key prompt is hidden. Do not type the key inside the command itself (for example `OPENROUTER_API_KEY=... python3 app.py`), because your shell saves commands in its history.
- To add or change a key, stop the server with `Ctrl+C` and run the command again. Keys are cleared whenever the server stops.
- For Gemini and Groq the terminal asks you to confirm the key belongs to a free account with billing disabled. For `custom` it asks for the https base URL, an optional model name, and a yes that charges may apply.

| Provider | Used for | Key requirement |
| --- | --- | --- |
| [OpenRouter](https://openrouter.ai/keys) | Free text, image, and voice models | Only $0 models are used |
| [Google Gemini](https://aistudio.google.com/app/apikey) | Free-tier text models | Free account with billing disabled |
| [Groq](https://console.groq.com/keys) | Free-plan text models | Free account with billing disabled |
| Other (your own) | Any OpenAI-compatible text API | Your own key. PromptPilot cannot check prices, so charges may apply |

## Features

### Assistant
- A **model menu** under the text box changes the text model without opening Settings.
- The arrow beside those options tucks them away, including image and voice settings, and the app remembers your choice.
- **Build a prompt** turns a rough idea into a structured prompt. **Image prompt** writes image-generation prompts. **Generate** answers directly.
- Replies **stream in** as they are written.
- **Follows your requirements.** Ask for short, long, a paragraph, bullet points, a table, a word count, a tone, or a language, and that overrides the defaults.
- **Web search** (optional) with source links in the answer.
- Reply language selection, voice dictation, read aloud, and reference-image attachments.
- A **context window meter** and per-reply token counts, when the provider reports them.

### Generate: text, image, and voice
- **Text:** paste a prompt or ask a question.
- **Image:** free OpenRouter image models, with aspect ratio and reference-image support where the model allows it.
- **Voice:** the built-in browser voice, or free OpenRouter AI voices with downloadable audio.

A media model is listed only when its ID ends in `:free` **and** every live endpoint price is $0. The server checks this again before each request. The free list can change or be empty.

### Prompt Studio
Write a prompt template with `{{variables}}`, compare two models on the same input, run multi-step workflows, check output format, and save versions.

### Guided tour
Select **Guide** and an arrow walks you through each control with a short explanation.

### One sidebar, desktop and mobile
Assistant, Prompt Studio, Guide, chat search, history, and settings live in one sidebar. On a computer it collapses to an icon rail. On a phone it slides in.

## Prompt-engineering playbook

[`Assistant_Rules.md`](Assistant_Rules.md) holds the rules the assistant follows. They are added to every Assistant request, so every model gets the same guidance:

- **All modes:** your requirements come first, never invent facts, use placeholders for missing details.
- **Prompt builder:** the six-part framework and a clear structure for complex tasks.
- **Image prompts** and **Text generation:** mode-specific defaults.

Edit the file to change how prompts are built. The change applies on the next request, with no restart. Keep the section headings unchanged, and never put personal data in it. The `Sources` section at the end is not sent to the model.

These are instructions sent with each request, not model training, so a small model may still miss a rule. They also use input tokens. To save tokens, each request carries at most the last 6 chat messages, up to 6,000 characters. Start a **New chat** for a new topic.

## Privacy and security

- API keys are entered only in the terminal. The browser never sees or sends one, and the server refuses keys sent from the page. They stay in server memory and are cleared when the server stops. They are never written to disk, browser storage, or logs.
- The server listens on `127.0.0.1` only and rejects requests from other websites.
- Chat history and Prompt Studio versions are stored in your browser.
- Shared knowledge in `Knowledge/` ships with the app. For each Assistant request, PromptPilot picks up to two sections whose keywords match (at most 1,800 characters, about 450 tokens) and sends them with your message. Nothing extra is sent when nothing matches. This is retrieval, not model training. To add a topic, add a `## ` section with a `Keywords:` line to a Markdown file there; keep personal data out because it is public.
- Notes are stored in a local SQLite database, `data/promptpilot.sqlite3`. The repository ships it with 5 prompt-engineering starter notes (no personal data), so a fresh clone already has them. Anything you add later stays on your computer: do not commit your own notes. **Use my notes** is on by default: up to 1,500 characters of matching note text are sent with your request to the selected model (or to the image service for images). Turn it off under **Reply options** to keep notes local; the browser remembers your choice. Their titles and contents are not shown in the app. There is currently no in-app screen for adding notes.
- Your prompts, recent chat messages, and any attached image **are sent to the provider you choose**. That provider's data policy applies. Do not send passwords or other secrets.
- Web search sends your query to DuckDuckGo and reads the result pages. Browser voice and dictation may use services from your browser or operating system.

## Limitations

- Free models have rate limits, and availability changes. The free router can pick a different model for each request.
- Gemini and Groq eligibility follows their published free-tier documentation. The app cannot check your billing plan or remaining quota.
- There is no free music generation. Some music models show a $0 headline price but charge per output, so they are excluded.
- Web search reads DuckDuckGo's HTML results. It can be rate-limited, or break if the page layout changes.

## Tests

The tests use a temporary database and fake providers. They never read `data/`, use your keys, or reach the internet. The app itself still has no dependencies.

```bash
python3 -m venv .venv
.venv/bin/pip install -r App_Testing/requirements-dev.txt
export PYTHONDONTWRITEBYTECODE=1                 # optional: stops Python from creating __pycache__ folders
.venv/bin/python -m pytest App_Testing                # everything
.venv/bin/python -m pytest App_Testing/test_api.py  # backend only, no browser
```

Browser tests use the installed Google Chrome. Without it, run `.venv/bin/playwright install chromium` and remove `channel="chrome"` in `App_Testing/test_e2e.py`.

## Project structure

```text
app.py               HTTP server, provider requests, streaming, web search, notes
Assistant_Rules.md   Prompt-engineering rules sent with Assistant requests
Knowledge/          Shared reference notes (smart_info.md); only matching sections are sent
Screen_UI/
  index.html         Home page and assistant
  app.js             Assistant logic
  guide.js           Guided tour
  styles.css         Assistant and home styles
  studio.html/js/css Prompt Studio, shown inside the assistant
App_Testing/         API and browser tests, test config, dev requirements
docs/promptpilot-demo.mp4  Demo video linked from this README
AGENTS.md            Contributor rules
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PROMPTPILOT_PORT` | `8765` | Server port |
| `PROMPTPILOT_DATA_DIR` | `./data` | Where the notes database is kept |
| `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY` | none | Optional keys read at startup. Prefer `--connect`, which keeps the key out of shell history. |
| `PROMPTPILOT_HOST` | `127.0.0.1` | Bind address. Keep the default: the app has no login, so do not expose it to a network. |
