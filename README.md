# PromptPilot

A local-first prompt and research assistant. Turn a rough idea into a clear, copy-ready prompt, write text, search the web with sources, and compare models side by side, using free hosted models.

It runs on your own computer, uses only Python's standard library and plain JavaScript, and has no build step.

![PromptPilot assistant](docs/screenshots/assistant.png)

## Quick start

Requires Python 3.10 or newer. There is nothing to install.

```bash
git clone https://github.com/Ayesha-Ramzan/Prompt-Pilot.git
cd Prompt-Pilot
python3 app.py
```

Open <http://127.0.0.1:8765>, go to **Settings**, and connect an API key.

| Provider | Used for | Key requirement |
| --- | --- | --- |
| [OpenRouter](https://openrouter.ai/keys) | Free text, image, and voice models | Only $0 models are used |
| [Google Gemini](https://aistudio.google.com/app/apikey) | Free-tier text models | Free account with billing disabled |
| [Groq](https://console.groq.com/keys) | Free-plan text models | Free account with billing disabled |

## Features

### Assistant
- The three mode tabs stay **docked at the bottom**, with a **model menu** beside them. Click a tab to open the writing panel; the arrow under that tab hides it.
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

![Generate voice](docs/screenshots/generate-voice.png)

With the panel closed, only the dock stays on screen:

![Docked mode tabs](docs/screenshots/dock-closed.png)

### Prompt Studio
Write a prompt template with `{{variables}}`, compare two models on the same input, run multi-step workflows, check output format, and save versions.

![Prompt Studio](docs/screenshots/prompt-studio.png)

### Guided tour
Select **Guide** and an arrow walks you through each control with a short explanation.

![Guided tour](docs/screenshots/guide.png)

### One sidebar, desktop and mobile
Assistant, Prompt Studio, Guide, chat search, history, and settings live in one sidebar. On a computer it collapses to an icon rail. On a phone it slides in.

| Collapsed sidebar | Phone | Phone sidebar |
| --- | --- | --- |
| ![Collapsed sidebar](docs/screenshots/sidebar-collapsed.png) | ![Phone](docs/screenshots/mobile.png) | ![Phone sidebar](docs/screenshots/mobile-sidebar.png) |

### Home page

![Home page](docs/screenshots/home.png)

## Prompt-engineering playbook

[`prompt_playbook.md`](prompt_playbook.md) holds the rules the assistant follows. They are added to every Assistant request, so every model gets the same guidance:

- **All modes:** your requirements come first, never invent facts, use placeholders for missing details.
- **Prompt builder:** the six-part framework and a clear structure for complex tasks.
- **Image prompts** and **Text generation:** mode-specific defaults.

Edit the file to change how prompts are built. The change applies on the next request, with no restart. Keep the section headings unchanged, and never put personal data in it. The `Sources` section at the end is not sent to the model.

These are instructions sent with each request, not model training, so a small model may still miss a rule. They also use input tokens. To save tokens, each request carries at most the last 6 chat messages, up to 6,000 characters. Start a **New chat** for a new topic.

## Privacy and security

- API keys stay in server memory and are cleared when the server stops. They are never written to disk, browser storage, or logs.
- The server listens on `127.0.0.1` only and rejects requests from other websites.
- Chat history and Prompt Studio versions are stored in your browser.
- Private notes are stored in a local SQLite database under `data/`, which Git ignores. They are sent to a model only when you turn on **Use my notes** for that request (up to 1,500 characters of relevant text). Their titles and contents are not shown in the app. There is currently no in-app screen for adding notes.
- Your prompts, recent chat messages, and any attached image **are sent to the provider you choose**. That provider's data policy applies. Do not send passwords or other secrets.
- Web search sends your query to DuckDuckGo and reads the result pages. Browser voice and dictation may use services from your browser or operating system.

## Limitations

- Free models have rate limits, and availability changes. The free router can pick a different model for each request.
- Gemini and Groq eligibility follows their published free-tier documentation. The app cannot check your billing plan or remaining quota.
- There is no free music generation. Some music models show a $0 headline price but charge per output, so they are excluded.
- Web search reads DuckDuckGo's HTML results. It can be rate-limited, or break if the page layout changes.

## Project structure

```text
app.py               HTTP server, provider requests, streaming, web search, notes
prompt_playbook.md   Prompt-engineering rules sent with Assistant requests
static/
  index.html         Home page and assistant
  app.js             Assistant logic
  guide.js           Guided tour
  styles.css         Assistant and home styles
  studio.html/js/css Prompt Studio, shown inside the assistant
docs/screenshots/    Images used in this README
AGENTS.md            Contributor rules
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PROMPTPILOT_PORT` | `8765` | Server port |
| `PROMPTPILOT_DATA_DIR` | `./data` | Where the notes database is kept |
| `OPENROUTER_API_KEY` | none | Optional key loaded at startup |
| `PROMPTPILOT_HOST` | `127.0.0.1` | Bind address. Keep the default: the app has no login, so do not expose it to a network. |
