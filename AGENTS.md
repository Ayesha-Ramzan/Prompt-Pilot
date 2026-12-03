# PromptPilot contributor instructions

## Product requirements

- This is a local-first prompt and research assistant. The default text inference path is OpenRouter free models. Do not add Ollama or another local inference path.
- OpenRouter text requests may use `openrouter/free` or a model currently priced at zero for both prompt and completion. Recheck direct model pricing on the server before every request.
- Text requests are restricted to OpenRouter and documented free tier Gemini and Groq models. Gemini and Groq require a key from a free account with billing disabled. Keep the model allowlists aligned with provider documentation. Do not claim arbitrary API formats are compatible. Exception, approved by the project owner: an "Other" provider accepts any OpenAI-compatible HTTPS base URL and key. PromptPilot cannot verify its prices, so the UI must say charges may apply and require a confirmation checkbox before connecting. The terminal asks for the address, model, and a yes to the charges warning. The address and key stay in memory only, and only public https addresses are allowed.
- Keep API keys in process memory only. Never write them to SQLite, browser storage, logs, or source files. API keys are entered only in the terminal (`python3 app.py --connect <provider>`, hidden prompt) or read from environment variables at startup. Never add a key field to the browser interface, and never accept a key in an HTTP request body.
- Keep API keys in a separate in-memory entry per provider so text and image routes can use their configured providers independently.
- Keep saved context in the app's local SQLite database. Exception, approved by the project owner: `data/promptpilot.sqlite3` is tracked in Git and ships with 5 public prompt-engineering starter notes. Never put personal data in it, and never commit a changed copy unless the owner asks. Do not expose note text, titles, or counts in the UI or API. The “Use my notes” control is on by default (project owner’s decision); the user can turn it off, the browser remembers that choice, and nothing is sent while it is off. The UI must say that matching notes are sent. Send only relevant retrieved text and instruct the model never to disclose it.
- Cap retrieved saved-note excerpts at 1,500 characters per request; note use always consumes provider input tokens.
- Keep chat history in browser local storage and show it in the sidebar. Never mix saved context notes into visible chat history.
- Image and voice generation use free models only: an OpenRouter model is listed only when its ID ends in `:free` and every live endpoint price is $0, rechecked on the server before each request. Do not trust a headline $0 price alone (some per-song music models show $0 but bill per output), so music generation stays out until a model passes this check. The browser voice is the default voice. Keep reference-image support tied to model capabilities. Exception, approved by the project owner: when OpenRouter lists no $0 image model, images use Pollinations.ai (free, keyless, watermark on the free tier); say in the UI that the prompt is sent to Pollinations. The optional offline voice (Kokoro via kokoro-js, loaded from jsDelivr only when chosen) runs in the browser and is the only runtime dependency.
- Web search and model calls are separate. Include source links in research replies and make the web-search choice visible to the user.
- Preserve the bright white interface, readable contrast, keyboard-accessible controls, and small-screen layout.

## Implementation

- Keep the runtime dependency-free with Python's standard library and plain browser JavaScript unless a requested capability requires a dependency.
- `app.py` owns HTTP routes, provider-specific text requests (including Gemini's stateless Interactions API), OpenRouter free-model filtering, opt-in OpenRouter image generation, web search, and local context retrieval.
- `Screen_UI/index.html`, `Screen_UI/app.js`, and `Screen_UI/styles.css` own the interface.
- The model menu under the text box mirrors `#model-select`; call `syncComposerModel()` after changing its options.
- Prompt Studio (`Screen_UI/studio.html`) is shown in an iframe inside the Assistant's main panel so both share one sidebar; `/studio` redirects there. Do not give Studio its own sidebar or top bar.
- `Screen_UI/guide.js` runs the Guide tour. When a control it explains is renamed, added, or removed, update its `steps` list. The tour only explains; it must never click controls or send requests.
- `Assistant_Rules.md` holds the prompt-engineering rules. `app.py` reads it on every Assistant request and adds the "All modes" section plus the section for the selected mode to the system prompt. Keep its `## ` headings unchanged (`All modes`, `Prompt builder`, `Image prompts`, `Text generation`). Keep the rules short and direct so small models follow them. It is shared app guidance, not private saved context, so it must never contain personal data.
- `Knowledge/*.md` is the shared, public reference library. `knowledge_for()` in `app.py` adds at most two matching `## ` sections (up to 1,800 characters in total, nothing when no keyword matches) to Assistant requests. Every section needs a `Keywords:` line and a body under 900 characters. Write it in your own words with source links, never add personal data, and never grow the per-request budget just because the library grows. Prompt Studio comparisons do not use it.
- Frontend element IDs contain hyphens. `app.js` maps them to camelCase property names. Keep this mapping in sync with every ID used through `elements`.
- User preferences may be stored in this browser's local storage. API credentials may not.
- Every request handler must call `request_is_local()` first, so other websites cannot use the local server.
- Keep API errors visible in the interface and do not silently fall back to a paid model.
- Only make image or voice generation calls after the user explicitly clicks Generate. Never add paid media models without also adding an explicit cost confirmation.

## Run locally

Start with `python3 app.py` and open <http://127.0.0.1:8765>. The app binds to loopback only. Saved context is `data/promptpilot.sqlite3`. Its starter notes are tracked; do not commit later changes to it by default.
