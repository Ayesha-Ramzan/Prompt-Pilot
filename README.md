# PromptPilot

A local web app for writing stronger text and image-generation prompts, generating text, searching the web, and using your own saved context with hosted models. It does not run local models.

## Start it

Requires Python 3.10 or newer. The app uses only Python's standard library.

```bash
python3 app.py
```

Open <http://127.0.0.1:8765>, then open Settings and connect a provider API key. Text providers are OpenRouter, Google Gemini, and Groq. OpenRouter uses zero-price routing. Gemini and Groq are filtered to supported models with documented free tiers and require a key from an account with billing disabled.

## Features

- Prompt-engineering playbook in `prompt_playbook.md` is added to every Assistant request, so every model follows the same rules; edit it to change how prompts are built
- Prompt builder is selected by default: turn a rough idea into a copy-ready prompt with role, task, input data/context, rules, output format, quality checks, and exclusions
- Separate text-generation and image-prompt modes
- Reference-image camera/file attachment for image-aware prompt writing and supported image editing models
- Optional voice dictation and answer playback using browser speech recognition/synthesis and installed browser voices
- Select a reply language or type a custom one
- Optional, explicitly confirmed OpenRouter image generation from a refined image prompt; the image catalog includes models from multiple vendors and can use references when supported
- Live model picker for supported provider model catalogs; OpenRouter models are filtered to $0 input and output pricing, plus its free auto router
- Per-request temperature, Top-P, Top-K, and thinking controls; model-specific options are only sent when listed as supported
- Per-answer input/output token usage and remaining context when the selected provider reports those values
- Editable system instructions saved in this browser
- Optional web search with readable excerpts and source links
- Private notes stored in a local SQLite database under `data/`; note titles, text, and count are not shown in the app or exposed by its API
- Notes stay local for model requests by default; a per-request toggle is required before relevant note text is sent to the selected API
- Chat history appears in the sidebar and is kept in this browser's local storage
- No local or Ollama model dependency

## Privacy and limitations

Provider API keys are held in server memory separately and cleared when the server exits. Prompts, included chat history, system instructions, and any attached reference image are sent to the selected API. Saved notes are not sent unless you explicitly turn on “Use my notes”; only up to 1,500 characters of relevant retrieved text are included for that request. A hosted provider receives those excerpts when opted in, and note use consumes input tokens. The model is instructed to use notes privately without displaying them. The app binds to loopback and the local data directory is permission-restricted. Search queries and fetched page requests go to DuckDuckGo and the websites being read. Browser speech recognition/synthesis may process audio through browser or OS services, depending on your setup.

Web search uses DuckDuckGo's HTML results page without a search API key. It can be rate-limited or change its markup. Search and page reading can fail for some sites. The app displays the links it retrieved so you can check the sources.

The free router can select different models between requests. OpenRouter text model prompt and completion prices are checked again on the server before a selected model is used. Gemini and Groq eligibility is based on public free tier documentation, and the app cannot inspect your billing plan or live quota. The model picker shows context and maximum output where published. Groq daily token limits show the public Free Plan baseline. No image model in OpenRouter's current catalog is confirmed free; image generation requires a separate confirmation and its reported cost is shown when returned. Browser voice is the no-API, no-model-cost default. Token/context fields are unavailable when a provider omits usage or context-window metadata. Model availability, privacy terms, controls, and request limits can change. Review provider details before sending private information.

The app listens only on `127.0.0.1` so the API key stays on this computer. Saved notes are kept in a private SQLite database under `data/`.
