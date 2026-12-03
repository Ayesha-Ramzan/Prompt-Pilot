let storedChats = [];
try { storedChats = JSON.parse(localStorage.getItem("promptpilot.chats") || "[]"); } catch { storedChats = []; }
if (!Array.isArray(storedChats)) storedChats = [];
storedChats = storedChats.filter((chat) => chat && typeof chat.id === "string" && Array.isArray(chat.messages));
if (!storedChats.length) {
  try {
    const legacy = JSON.parse(localStorage.getItem("promptpilot.messages") || "[]");
    if (Array.isArray(legacy) && legacy.length) storedChats.push({ id: `legacy-${Date.now()}`, title: "Earlier conversation", updated: Date.now(), messages: legacy });
  } catch { /* ignore damaged legacy history */ }
}
storedChats.sort((a, b) => (b.updated || 0) - (a.updated || 0));

const state = {
  mode: "prompt",
  output: ["image", "voice"].includes(localStorage.getItem("promptpilot.output")) ? localStorage.getItem("promptpilot.output") : "text",
  speechModels: [],
  busy: false,
  chats: storedChats,
  chatId: storedChats[0]?.id || null,
  messages: storedChats[0]?.messages || [],
  referenceImage: "",
  controller: null, // AbortController for the reply being written; Stop aborts it.
  editing: null, // index of the user message being edited in place
  voiceEditing: null, // index of the voice result whose words are being edited
  speakingIndex: null, // message currently played with the browser voice
  recognition: null, // active microphone session
  replyTo: null, // { role, text, voice } of the message being replied to, shown above the composer
};

const elements = Object.fromEntries([
  "composer-model", "composer-model-field", "composer-tools", "tools-arrow", "new-chat", "open-chat", "open-studio", "studio-frame", "sidebar", "sidebar-open", "sidebar-close", "sidebar-backdrop", "display-name", "profile-name", "profile-avatar", "top-settings", "chat-view", "history-list",
  "welcome", "conversation", "message-input", "send-button", "search-toggle", "busy-state",
  "busy-label", "settings-modal", "close-settings", "api-key", "toggle-key", "save-key", "key-state",
  "provider-status", "toast", "model-select", "refresh-models", "model-state", "thinking-level",
  "temperature", "temperature-value", "system-instructions", "save-preferences", "model-pill-name",
  "top-p", "top-p-value", "top-k", "top-k-value",
  "image-options", "image-model", "image-ratio", "voice-input", "reply-language", "reply-language-custom", "use-notes-toggle", "provider-select",
  "image-model-settings", "refresh-image-models", "image-model-state", "voice-select", "attach-image", "reference-image-input", "reference-preview", "reference-preview-image", "remove-reference", "reply-chip", "reply-chip-label", "reply-chip-text", "reply-chip-close",
  "provider-help", "api-key-label", "output-switch", "toggle-options", "voice-options", "speech-model", "speech-voice", "speech-voice-label", "speech-note", "chat-search", "rail-search", "rail-history", "context-meter", "context-meter-percent", "context-meter-bar", "context-meter-fill", "context-meter-detail", "model-price-note", "provider-key-link",
].map((id) => [id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), document.getElementById(id)]));

const generationDefaults = {temperature: 0.25, thinking: "off", topP: 0.95, topK: 40};
if (localStorage.getItem("promptpilot.generationDefaults") !== "2") {
  for (const key of Object.keys(generationDefaults)) localStorage.removeItem("promptpilot." + key);
  localStorage.setItem("promptpilot.generationDefaults", "2");
}

const preferences = {
  model: localStorage.getItem("promptpilot.model") || "openrouter/free",
  temperature: Number(localStorage.getItem("promptpilot.temperature") ?? generationDefaults.temperature),
  thinking: localStorage.getItem("promptpilot.thinking") ?? generationDefaults.thinking,
  systemInstructions: localStorage.getItem("promptpilot.systemInstructions") || "",
  provider: ["google", "groq", "custom"].includes(localStorage.getItem("promptpilot.provider")) ? localStorage.getItem("promptpilot.provider") : "openrouter",
  replyLanguage: localStorage.getItem("promptpilot.replyLanguage") || "auto",
  customLanguage: localStorage.getItem("promptpilot.customLanguage") || "",
  topP: Number(localStorage.getItem("promptpilot.topP") ?? generationDefaults.topP),
  topK: Number(localStorage.getItem("promptpilot.topK") ?? generationDefaults.topK),
};

const providerInfo = {
  openrouter: { name: "OpenRouter", keyUrl: "https://openrouter.ai/keys", keyLabel: "OpenRouter API key" },
  google: { name: "Google Gemini", keyUrl: "https://aistudio.google.com/app/apikey", keyLabel: "Google AI API key" },
  groq: { name: "Groq", keyUrl: "https://console.groq.com/keys", keyLabel: "Groq API key" },
};

function esc(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  custom: { name: "Custom provider", keyUrl: "", keyLabel: "API key for your provider" },
}

function formatInline(text) {
  const pattern = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])/g;
  let output = "";
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    const [, code, bold, alternateBold, italic] = match;
    output += esc(text.slice(offset, match.index));
    if (code != null) output += `<code>${esc(code)}</code>`;
    else if (italic != null) output += `<em>${esc(italic)}</em>`;
    else output += `<strong>${esc(bold ?? alternateBold)}</strong>`;
    offset = match.index + match[0].length;
  }
  return output + esc(text.slice(offset));
}

// Drops decorative Markdown that models add (rules, quote marks, table pipes, emphasis marks).
// Fenced code is left exactly as written.
function tidyAnswer(text) {
  return String(text).replace(/\r\n?/g, "\n").split(/(^\s*```[\s\S]*?(?:^\s*```\s*$|(?![\s\S])))/m).map((part, index) => {
    if (index % 2) return part;
    return part
      .replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, "")
      .replace(/^[ \t]*(?:>[ \t]?)+/gm, "")
      .replace(/^[ \t]*\|?(?:[ \t]*:?-{2,}:?[ \t]*\|)+(?:[ \t]*:?-{2,}:?)?[ \t]*\n?/gm, "")
      .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_, row) => row.split("|").map((cell) => cell.trim()).join(" · "));
  }).join("").replace(/\n{3,}/g, "\n\n").trim();
}

// Plain text for the clipboard and the browser voice: no Markdown marks, code kept as is.
function plainAnswer(text) {
  return tidyAnswer(text).split(/(^\s*```[\s\S]*?(?:^\s*```\s*$|(?![\s\S])))/m).map((part, index) => {
    if (index % 2) return part.replace(/^\s*```.*\n?/gm, "");
    return part
      .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
      .replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/g, "$1$2")
      .replace(/(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])/g, "$1")
      .replace(/`([^`\n]+)`/g, "$1")
      .replace(/^([ \t]*)[*+][ \t]+/gm, "$1- ");
  }).join("").trim();
}

function formatAnswer(text) {
  const blocks = [];
  let list;
  let code;
  const closeList = () => {
    if (list) blocks.push(`</${list}>`);
    list = undefined;
  };
  for (const line of tidyAnswer(text).split("\n")) {
    if (code) {
      if (/^\s*```\s*$/.test(line)) {
        blocks.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
        code = undefined;
      } else code.push(line);
      continue;
    }
    const item = line.match(/^\s*(?:(\d{1,9})[.)]|[-*+])\s+(.+)$/);
    if (item) {
      const tag = item[1] ? "ol" : "ul";
      if (tag !== list) {
        closeList();
        blocks.push(item[1] ? `<ol start="${Number(item[1])}">` : "<ul>");
        list = tag;
      }
      blocks.push(`<li>${formatInline(item[2])}</li>`);
      continue;
    }
    closeList();
    if (/^\s*```/.test(line)) code = [];
    else if (!line.trim()) blocks.push('<div class="answer-gap"></div>');
    else if (/^#{1,6}\s+\S/.test(line)) blocks.push(`<h3>${formatInline(line.replace(/^#+\s+/, ""))}</h3>`);
    else blocks.push(`<div>${formatInline(line)}</div>`);
  }
  closeList();
  if (code) blocks.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
  return blocks.join("");
}

function fitComposer() {
  elements.messageInput.style.height = "auto";
  elements.messageInput.style.height = `${Math.min(elements.messageInput.scrollHeight, 190)}px`;
}

function toast(message, isError = false) {
  elements.toast.textContent = message;
  elements.toast.classList.toggle("error", isError);
  elements.toast.classList.add("visible");
  window.clearTimeout(toast.timeout);
  toast.timeout = window.setTimeout(() => elements.toast.classList.remove("visible"), 3000);
}

// Writes chat history to this browser. Images and audio stay in memory only (they would fill the
// storage quota); the saved copy notes what was left out. A full or blocked store must not break chat.
function storeChats() {
  const saved = state.chats.map((chat) => ({ ...chat, messages: chat.messages.map(({ imageUrl, imageCost, referenceImage, audioUrl, ...message }) => {
    if (/^https:\/\//.test(imageUrl || "") && imageUrl.length < 2000) return { ...message, imageUrl, imageCost };
    if (imageUrl) return { ...message, mediaMissing: "image" };
    return audioUrl ? { ...message, mediaMissing: "audio" } : message;
  }) }));
  try {
    localStorage.setItem("promptpilot.chats", JSON.stringify(saved));
    return true;
  } catch {
    toast("Browser storage is full or blocked, so this chat is not saved. Delete old chats.", true);
    return false;
  }
}

function saveMessages() {
  if (!state.messages.length) return;
  const firstUser = state.messages.find((message) => message.role === "user")?.content || "New conversation";
  const existing = state.chats.find((chat) => chat.id === state.chatId);
  const record = {
    id: state.chatId || `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: existing?.title || firstUser.replace(/\s+/g, " ").slice(0, 54),
    pinned: Boolean(existing?.pinned),
    updated: Date.now(),
    messages: state.messages.slice(-40).map((message) => ({ ...message })),
  };
  state.chatId = record.id;
  state.chats = [record, ...state.chats.filter((chat) => chat.id !== record.id)];
  const recent = state.chats.filter(chat => !chat.pinned).slice(0, 30);
  state.chats = state.chats.filter(chat => chat.pinned || recent.includes(chat));
  if (storeChats()) localStorage.removeItem("promptpilot.messages");
  renderHistory();
}

const deleteDialog = document.getElementById("delete-dialog");
let deleteTarget;

function requestDeletion(chatId) {
  if (state.busy) return toast("Wait for the current reply to finish.");
  deleteTarget = chatId;
  const chat = state.chats.find(item => item.id === chatId);
  document.getElementById("delete-heading").textContent = chat ? "Delete chat?" : "Clear chat history?";
  document.getElementById("delete-description").textContent = chat
    ? `“${chat.title}” will be removed from this browser.`
    : `All ${state.chats.length} saved chats will be removed from this browser.`;
  deleteDialog.returnValue = "";
  deleteDialog.showModal();
}

deleteDialog.addEventListener("close", () => {
  if (deleteDialog.returnValue !== "delete" || state.busy) return;
  state.chats = deleteTarget === null ? [] : state.chats.filter(chat => chat.id !== deleteTarget);
  if (storeChats()) localStorage.removeItem("promptpilot.messages");
  if (deleteTarget === null || deleteTarget === state.chatId) {
    state.chatId = state.chats[0]?.id || null;
    state.messages = state.chats[0]?.messages.slice() || [];
    resetDraft();
    renderMessages();
    elements.chatView.classList.toggle("has-messages", state.messages.length > 0);
  }
  renderHistory();
  elements.newChat.focus();
});

function resetDraft() {
  state.editing = null;
  state.voiceEditing = null;
  state.speakingIndex = null;
  window.speechSynthesis?.cancel();
  clearReply();
  elements.messageInput.value = "";
  elements.messageInput.style.height = "auto";
  clearReferenceImage();
}

const chatActions = document.getElementById("chat-actions");
const renameDialog = document.getElementById("rename-chat");
const titleInput = document.getElementById("chat-title");
let optionsId;

elements.historyList.addEventListener("click", event => {
  const trigger = event.target.closest("[data-options]");
  if (!trigger) return;
  optionsId = trigger.dataset.options;
  const chat = state.chats.find(item => item.id === optionsId);
  chatActions.querySelector("[data-action=pin]").textContent = chat.pinned ? "Unpin" : "Pin";
  const rect = trigger.getBoundingClientRect();
  chatActions.style.left = Math.max(6, Math.min(rect.right - 148, innerWidth - 154)) + "px";
  chatActions.style.top = (rect.bottom + 135 < innerHeight ? rect.bottom : rect.top - 128) + "px";
});

function persistHistoryEdit() {
  storeChats();
  renderHistory();
  elements.historyList.querySelector(`[data-options="${CSS.escape(optionsId)}"]`)?.focus();
}

chatActions.addEventListener("click", event => {
  const action = event.target.closest("[data-action]")?.dataset.action;
  const chat = state.chats.find(item => item.id === optionsId);
  if (!action || !chat) return;
  chatActions.hidePopover();
  if (action === "pin") {
    chat.pinned = !chat.pinned;
    persistHistoryEdit();
  } else if (action === "rename") {
    titleInput.value = chat.title;
    renameDialog.showModal();
    titleInput.select();
  } else if (action === "delete") requestDeletion(chat.id);
});

renameDialog.querySelector("form").addEventListener("submit", event => {
  if (event.submitter?.value === "cancel") return;
  event.preventDefault();
  const title = titleInput.value.trim();
  if (!title) {
    titleInput.setCustomValidity("Enter a chat name.");
    titleInput.reportValidity();
    return;
  }
  const chat = state.chats.find(item => item.id === optionsId);
  renameDialog.close();
  if (chat) {
    chat.title = title;
    persistHistoryEdit();
  }
});
titleInput.addEventListener("input", () => titleInput.setCustomValidity(""));
renameDialog.addEventListener("close", () => titleInput.setCustomValidity(""));

const narrowScreen = window.matchMedia("(max-width: 680px)");

// Wide screens remember the choice. On phones the sidebar is a drawer that starts closed.
function preferredSidebar() {
  return !narrowScreen.matches && localStorage.getItem("promptpilot.sidebar") !== "hidden";
}

function sidebarIsOpen() {
  return !document.getElementById("assistant").classList.contains("sidebar-closed");
}

function setSidebar(open, remember = false) {
  document.getElementById("assistant").classList.toggle("sidebar-closed", !open);
  elements.sidebarOpen.setAttribute("aria-expanded", String(open));
  elements.sidebarClose.setAttribute("aria-expanded", String(open));
  document.querySelector(".main-panel").inert = open && narrowScreen.matches;
  if (remember && !narrowScreen.matches) localStorage.setItem("promptpilot.sidebar", open ? "shown" : "hidden");
}

function closeDrawer() {
  if (narrowScreen.matches) setSidebar(false);
}

// Prompt Studio opens inside the main panel, so the sidebar stays exactly the same.
function showView(name) {
  const studio = name === "studio";
  if (studio && !elements.studioFrame.getAttribute("src")) elements.studioFrame.src = "/static/studio.html";
  elements.studioFrame.classList.toggle("hidden", !studio);
  elements.chatView.classList.toggle("hidden", studio);
  (studio ? elements.openStudio : elements.openChat).setAttribute("aria-current", "page");
  (studio ? elements.openChat : elements.openStudio).removeAttribute("aria-current");
  document.title = studio ? "Prompt Studio · PromptPilot" : "PromptPilot · Your research and prompt assistant";
}

function renderHistory() {
  function section(label, chats) {
    if (!chats.length) return "";
    return `<div class="history-section">${label}</div>` + chats.map(chat => `
      <div class="history-entry">
        <button class="history-item ${chat.id === state.chatId ? "active" : ""}" data-chat-id="${esc(chat.id)}" title="${esc(chat.title)}"><span class="history-title">${esc(chat.title)}</span></button>
        <button type="button" class="chat-more" data-options="${esc(chat.id)}" popovertarget="chat-actions" aria-label="Options for ${esc(chat.title)}">⋯</button>
      </div>`).join("");
  }
  const query = elements.chatSearch.value.trim().toLowerCase();
  const matches = query ? state.chats.filter(chat => chat.title.toLowerCase().includes(query)) : state.chats;
  const pinned = matches.filter(chat => chat.pinned);
  elements.historyList.innerHTML = section("Pinned", pinned) + section(pinned.length ? "Recent" : "", matches.filter(chat => !chat.pinned));
  if (query && !matches.length) {
    elements.historyList.textContent = "No chats match";
  } else if (state.chats.length) {
    elements.historyList.insertAdjacentHTML("beforeend", '<button class="clear-history">Clear history</button>');
    elements.historyList.querySelector(".clear-history").onclick = () => requestDeletion(null);
  } else {
    elements.historyList.textContent = "No saved chats";
  }
  elements.historyList.querySelectorAll("[data-chat-id]").forEach((button) => button.addEventListener("click", () => {
    if (state.busy) return;
    const chat = state.chats.find((item) => item.id === button.dataset.chatId);
    if (!chat) return;
    showView("assistant");
    state.chatId = chat.id;
    resetDraft();
    state.messages = chat.messages.slice();
    renderMessages();
    renderHistory();
    closeDrawer();
    elements.chatView.classList.toggle("has-messages", state.messages.length > 0);
    elements.conversation.scrollTop = elements.conversation.scrollHeight;
  }));
}

const EDITABLE_MODES = new Set(["prompt", "image", "chat"]);
const canEdit = (message) => message.role === "user" && (message.mode == null || EDITABLE_MODES.has(message.mode)) && message.content !== "/usage";

function userActions(message, index) {
  if (state.editing === index) {
    return `<div class="edit-box"><textarea class="edit-input" data-edit-input="${index}" aria-label="Edit your message" rows="3">${esc(message.content)}</textarea>
      <div class="edit-actions"><button type="button" class="edit-cancel" data-edit-cancel="${index}">Cancel</button><button type="button" class="edit-send" data-edit-send="${index}">Send</button></div>
      <small class="edit-note">Sending replaces this message and every reply after it.</small></div>`;
  }
  return `<div class="message-actions">
      <button type="button" class="message-action" data-copy-index="${index}" aria-label="Copy your message">Copy</button>
      <button type="button" class="message-action" data-reply-index="${index}" aria-label="Reply to this message">Reply</button>
      ${canEdit(message) ? `<button type="button" class="message-action" data-edit-index="${index}" aria-label="Edit your message" ${state.busy ? "disabled" : ""}>Edit</button>` : ""}
    </div>`;
}

const WAVE = Array.from({ length: 34 }, (_, i) => 22 + ((i * 37 + (i % 5) * 11) % 70));

function voiceCard(message, index) {
  const editing = state.voiceEditing === index;
  const transcript = editing
    ? `<div class="edit-box"><textarea class="edit-input" data-voice-edit-input="${index}" aria-label="Edit the spoken words" rows="2">${esc(message.content)}</textarea>
        <div class="edit-actions"><button type="button" class="edit-cancel" data-voice-edit-cancel="${index}">Cancel</button><button type="button" class="edit-send" data-voice-edit-save="${index}">${message.voiceModel ? "Regenerate voice" : "Save and play"}</button></div></div>`
    : `<p class="voice-transcript">“${esc(message.content)}”</p>`;
  const audio = message.audioUrl ? safeAudioUrl(message.audioUrl) : "";
  const tools = editing ? "" : `<div class="message-actions voice-actions">
      <button type="button" class="message-action" data-voice-edit="${index}" ${state.busy ? "disabled" : ""}>Edit words</button>
      <button type="button" class="message-action" data-copy-index="${index}">Copy words</button>
      <button type="button" class="message-action" data-reply-index="${index}" title="Reply with a change, e.g. add “thank you” at the end">Reply to change</button>
      ${audio ? `<a class="message-action" href="${esc(audio)}" download="promptpilot-voice.${message.audioUrl.startsWith("data:audio/wav") ? "wav" : "mp3"}">Download</a>` : ""}
    </div>`;
  if (audio) {
    return `<div class="voice-card ai"><div class="voice-info"><audio controls src="${esc(audio)}"></audio><small>${esc(message.voiceLabel || "AI voice")}</small></div></div>${transcript}${tools}`;
  }
  const playing = state.speakingIndex === index;
  return `<div class="voice-card${playing ? " playing" : ""}">
      <button type="button" class="voice-play" data-voice-play="${index}" aria-label="${playing ? "Stop voice" : "Play voice"}"><span class="${playing ? "stop-icon" : "play-icon"}" aria-hidden="true"></span></button>
      <div class="voice-info"><div class="voice-wave" aria-hidden="true">${WAVE.map((h, i) => `<i style="--h:${h}%;--d:${(i % 7) * 0.09}s"></i>`).join("")}</div>
        <small>${esc(message.voiceLabel || "Browser voice")} · plays on this device</small></div>
    </div>${transcript}${tools}`;
}

function startVoiceEdit(index) {
  if (state.busy) return;
  window.speechSynthesis?.cancel();
  markSpeaking(null);
  state.voiceEditing = index;
  renderMessages();
}

function cancelVoiceEdit() {
  state.voiceEditing = null;
  renderMessages();
}

// Save edited words: replay with the browser voice, or regenerate the AI voice file.
async function saveVoiceEdit(index) {
  const message = state.messages[index];
  const editor = elements.conversation.querySelector(`[data-voice-edit-input="${index}"]`);
  const words = editor ? editor.value.trim() : "";
  if (!message || !words) return toast("Write the words to speak.", true);
  state.voiceEditing = null;
  if (!message.voiceModel) {
    message.content = words;
    saveMessages();
    renderMessages();
    speakAnswer(index);
    return;
  }
  renderMessages();
  setBusy(true, "Regenerating voice…");
  try {
    message.audioUrl = message.voiceModel === LOCAL_VOICE
      ? await localVoice(words, message.voiceName || KOKORO_VOICES[0][0])
      : (await api("/api/speech", { method: "POST", body: JSON.stringify({ model: message.voiceModel, text: words, voice: message.voiceName || "" }) })).audio_url;
    message.content = words;
  } catch (error) {
    toast(`I couldn’t regenerate the voice. ${error.message}`, true);
  } finally {
    saveMessages();
    renderMessages();
    setBusy(false);
  }
}

function renderMessages() {
  elements.welcome.classList.toggle("hidden", state.messages.length > 0);
  elements.conversation.innerHTML = state.messages.map((message, index) => `
    <article class="message-row ${message.role === "user" ? "user-row" : "assistant-row"}${state.editing === index ? " editing" : ""}">
      <div class="message-avatar ${message.role === "user" ? "user-avatar" : "assistant-avatar"}">${message.role === "user" ? "Y" : "✳"}</div>
      <div class="message-body"><div class="message-meta"><strong>${message.role === "user" ? "You" : "PromptPilot"}</strong>${message.mode === "prompt" ? '<span class="prompt-tag">PROMPT BUILDER</span>' : ""}${message.stopped ? '<span class="stopped-tag">STOPPED</span>' : ""}</div>
        ${message.mode === "voice-result" ? voiceCard(message, index) : state.editing === index ? "" : `${message.replyTo ? `<div class="reply-quote"><strong>${message.replyTo.role === "user" ? "You" : "PromptPilot"}</strong><span>${esc(message.replyTo.text.slice(0, 220))}${message.replyTo.text.length > 220 ? "…" : ""}</span></div>` : ""}<div class="message-content">${message.role === "assistant" ? (message.stopped && !message.content ? '<em class="stopped-note">You stopped this reply before any text arrived.</em>' : formatAnswer(message.content)) : esc(message.content)}</div>`}
        ${message.mediaMissing && !message.imageUrl && !message.audioUrl ? `<p class="media-missing">The ${message.mediaMissing === "image" ? "image" : "audio file"} is not kept after the page reloads. Generate it again if you need it.</p>` : ""}
        ${message.role === "user" ? userActions(message, index) : ""}
        ${message.sources?.length ? `<div class="source-list"><span class="source-heading">SOURCES · ${message.sources.length}</span>${message.sources.map((source, sourceIndex) => { const link = safeSourceUrl(source.url); const label = `<span class="source-number">S${sourceIndex + 1}</span><span><strong>${esc(source.title)}</strong><small>${esc(link ? link.hostname : "Link unavailable")}${link ? " ↗" : ""}</small></span>`; return link ? `<a class="source-card" href="${esc(link.href)}" target="_blank" rel="noreferrer">${label}</a>` : `<span class="source-card source-card-invalid">${label}</span>`; }).join("")}</div>` : ""}
        ${message.imageUrl ? `<div class="generated-image">${message.imageUrl.startsWith("data:") ? `<img src="${esc(safeImageUrl(message.imageUrl))}" alt="Generated image"><a class="image-download" href="${esc(safeImageUrl(message.imageUrl))}" download="promptpilot-image.${message.imageUrl.startsWith("data:image/png") ? "png" : message.imageUrl.startsWith("data:image/webp") ? "webp" : "jpg"}">Download image</a>` : `<a href="${esc(safeImageUrl(message.imageUrl))}" target="_blank" rel="noreferrer"><img src="${esc(safeImageUrl(message.imageUrl))}" alt="Generated image"><span>Open or download image</span></a>`}${message.imageCost != null ? `<small>Reported image cost: $${Number(message.imageCost).toFixed(4)}</small>` : ""}</div>` : ""}
        ${message.audioUrl && message.mode !== "voice-result" ? `<div class="generated-audio"><audio controls src="${esc(safeAudioUrl(message.audioUrl))}"></audio><a href="${esc(safeAudioUrl(message.audioUrl))}" download="promptpilot-voice.${message.audioUrl.startsWith("data:audio/wav") ? "wav" : "mp3"}">Download audio</a></div>` : ""}
        ${message.role === "user" && message.referenceImage ? `<div class="reference-message"><img src="${esc(safeImageUrl(message.referenceImage))}" alt="Attached reference image"><small>Reference image</small></div>` : ""}
        ${message.role === "assistant" && message.usage ? `<div class="usage-line">${formatUsage(message.usage)}</div>` : ""}
        ${message.role === "assistant" && message.mode === "image" && !message.imageUrl ? `<button class="generate-image-button" data-generate-image="${index}">Generate free image</button>` : ""}
        ${message.role === "assistant" && message.content && message.mode !== "voice-result" ? `<button class="speak-answer" data-speak-index="${index}">Read aloud</button>` : ""}
        ${message.role === "assistant" && message.content && message.mode !== "voice-result" ? `<button class="copy-answer" data-copy-index="${index}">Copy answer</button><button class="copy-answer reply-answer" data-reply-index="${index}">Reply</button>` : ""}
      </div>
    </article>`).join("");
  elements.conversation.querySelectorAll("[data-copy-index]").forEach((button) => {
    button.addEventListener("click", async () => {
      const message = state.messages[Number(button.dataset.copyIndex)];
      try {
        await navigator.clipboard.writeText(message.role === "assistant" && message.mode !== "voice-result" ? plainAnswer(message.content) : message.content);
        toast(message.role === "user" ? "Message copied" : "Answer copied");
      } catch {
        toast("Could not copy. Select the text and copy it instead.", true);
      }
    });
  });
  elements.conversation.querySelectorAll("[data-reply-index]").forEach((button) => {
    button.addEventListener("click", () => setReply(Number(button.dataset.replyIndex)));
  });
  elements.conversation.querySelectorAll("[data-edit-index]").forEach((button) => {
    button.addEventListener("click", () => startEdit(Number(button.dataset.editIndex)));
  });
  elements.conversation.querySelectorAll("[data-edit-cancel]").forEach((button) => {
    button.addEventListener("click", cancelEdit);
  });
  elements.conversation.querySelectorAll("[data-edit-send]").forEach((button) => {
    button.addEventListener("click", () => submitEdit(Number(button.dataset.editSend)));
  });
  const editor = elements.conversation.querySelector("[data-edit-input]");
  if (editor) {
    const fit = () => { editor.style.height = "auto"; editor.style.height = `${Math.min(editor.scrollHeight, 320)}px`; };
    fit();
    editor.addEventListener("input", fit);
    editor.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); cancelEdit(); }
      if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); submitEdit(Number(editor.dataset.editInput)); }
    });
  }
  elements.conversation.querySelectorAll("[data-generate-image]").forEach((button) => {
    button.addEventListener("click", () => generateImage(Number(button.dataset.generateImage)));
  });
  elements.conversation.querySelectorAll("[data-voice-play]").forEach((button) => {
    button.addEventListener("click", () => speakAnswer(Number(button.dataset.voicePlay)));
  });
  elements.conversation.querySelectorAll("[data-voice-edit]").forEach((button) => {
    button.addEventListener("click", () => startVoiceEdit(Number(button.dataset.voiceEdit)));
  });
  elements.conversation.querySelectorAll("[data-voice-edit-cancel]").forEach((button) => {
    button.addEventListener("click", cancelVoiceEdit);
  });
  elements.conversation.querySelectorAll("[data-voice-edit-save]").forEach((button) => {
    button.addEventListener("click", () => saveVoiceEdit(Number(button.dataset.voiceEditSave)));
  });
  const voiceEditor = elements.conversation.querySelector("[data-voice-edit-input]");
  if (voiceEditor) {
    voiceEditor.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); cancelVoiceEdit(); }
      if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); saveVoiceEdit(Number(voiceEditor.dataset.voiceEditInput)); }
    });
    voiceEditor.focus();
    voiceEditor.setSelectionRange(voiceEditor.value.length, voiceEditor.value.length);
  }
  elements.conversation.querySelectorAll("[data-speak-index]").forEach((button) => {
    button.addEventListener("click", () => speakAnswer(Number(button.dataset.speakIndex)));
  });
  if (editor) {
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
    editor.closest(".message-row").scrollIntoView({ block: "nearest" });
  } else {
    elements.conversation.scrollTop = elements.conversation.scrollHeight;
  }
  updateContextMeter();
}

// Reply with a reference, like quoting a message in a chat app.
function setReply(index) {
  const message = state.messages[index];
  if (!message?.content) return;
  const voice = message.mode === "voice-result";
  state.replyTo = { role: message.role, text: message.content.slice(0, 1500), voice,
    ...(voice ? { voiceModel: message.voiceModel || "", voiceName: message.voiceName || message.voiceURI || "", voiceLabel: message.voiceLabel || "" } : {}) };
  if (voice && !(state.mode === "chat" && state.output === "voice")) {
    setMode("chat");
    elements.outputSwitch.querySelector('input[value="voice"]').click();
  }
  showReplyChip();
  elements.messageInput.placeholder = voice
    ? "Say what to change, e.g. add “thank you” at the end and remove “hello”"
    : "Write your reply about this message…";
  elements.messageInput.focus();
}

function showReplyChip() {
  const ref = state.replyTo;
  elements.replyChip.classList.toggle("hidden", !ref);
  if (!ref) return;
  elements.replyChipLabel.textContent = ref.voice ? "Changing this voice" : `Replying to ${ref.role === "user" ? "your message" : "PromptPilot"}`;
  elements.replyChipText.textContent = ref.text.length > 160 ? `${ref.text.slice(0, 160)}…` : ref.text;
}

function clearReply() {
  if (!state.replyTo) return;
  state.replyTo = null;
  showReplyChip();
  setMode(state.mode); // restores the placeholder
}

// Ask the text model to apply a spoken-words change, e.g. "add X at the end, remove Y".
async function rewriteSpokenWords(current, instruction) {
  const result = await api("/api/chat", { method: "POST", body: JSON.stringify({
    message: `You edit words that will be read aloud.\nCurrent words:\n"""${current}"""\n\nRequested change: ${instruction}\n\nReply with only the final words to read aloud, in the same language. No quotes, labels, or explanations.`,
    mode: "chat", search_web: false, model: preferences.model, temperature: 0.2, top_p: preferences.topP, top_k: preferences.topK,
    thinking_level: "off", system_instructions: "", reply_language: "auto", use_context: false, messages: [],
  }) });
  return String(result.answer || "").trim().replace(/^["“'”]+|["”'“]+$/g, "").trim();
}

function startEdit(index) {
  if (state.busy || !canEdit(state.messages[index] || {})) return;
  state.editing = index;
  renderMessages();
}

function cancelEdit() {
  const index = state.editing;
  state.editing = null;
  renderMessages();
  elements.conversation.querySelector(`[data-edit-index="${index}"]`)?.focus();
}

// Resend an edited message: it replaces the original and drops every message after it.
function submitEdit(index) {
  if (state.busy) return;
  const original = state.messages[index];
  const editor = elements.conversation.querySelector(`[data-edit-input="${index}"]`);
  const text = editor ? editor.value.trim() : "";
  if (!original || !text) return toast("Write a message first.", true);
  if (original.referenceImage && !acceptsImages()) return toast(NO_VISION, true);
  state.editing = null;
  state.messages = state.messages.slice(0, index);
  saveMessages();
  sendMessage({ text, mode: EDITABLE_MODES.has(original.mode) ? original.mode : state.mode, referenceImage: original.referenceImage || "", replyTo: original.replyTo || null });
}

function contextUsage(usage) {
  const input = Number.isFinite(usage.input_tokens) ? usage.input_tokens : null;
  const output = Number.isFinite(usage.output_tokens) ? usage.output_tokens : null;
  const total = Number.isFinite(usage.total_tokens) ? usage.total_tokens : (input != null && output != null ? input + output : null);
  const inputOnly = usage.context_kind === "input";
  const windowSize = Number(usage.context_window);
  return { used: inputOnly ? input : total, windowSize: Number.isFinite(windowSize) && windowSize > 0 ? windowSize : null, inputOnly };
}

function updateContextMeter() {
  const last = state.messages.findLast((message) => message.role === "assistant" && message.usage);
  const { used, windowSize, inputOnly } = last ? contextUsage(last.usage) : {};
  const percent = used != null && windowSize ? Math.min(100, (used / windowSize) * 100) : 0;
  const fmt = (value) => new Intl.NumberFormat().format(value);
  const short = (value) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: value < 10000 ? 1 : 0 }).format(value);
  elements.contextMeterFill.style.width = percent > 0 ? `max(4px, ${percent}%)` : "0";
  elements.contextMeter.dataset.level = percent >= 90 ? "full" : percent >= 75 ? "high" : "ok";
  elements.contextMeterBar.setAttribute("aria-valuenow", String(Math.round(percent)));
  elements.contextMeterPercent.textContent = used != null && windowSize ? `${percent < 1 && percent > 0 ? "<1" : Math.round(percent)}%` : "—";
  elements.contextMeterDetail.textContent = used == null ? "Shows after the first reply"
    : windowSize ? `${fmt(used)} / ${short(windowSize)}${inputOnly ? " input" : ""} · ${short(Math.max(0, windowSize - used))} left`
    : `${fmt(used)} tokens · limit not reported`;
  elements.contextMeter.title = `Context window: ${elements.contextMeterDetail.textContent}`;
}

// The model menu under the text box mirrors the text model in Settings.
function syncComposerModel() {
  elements.composerModel.innerHTML = [...elements.modelSelect.options]
    .map((option) => `<option value="${esc(option.value)}">${esc(option.textContent.split(" · ").slice(0, option.value === "openrouter/free" ? 2 : 1).join(" · "))}</option>`).join("");
  elements.composerModel.value = elements.modelSelect.value;
  elements.composerModel.title = elements.modelSelect.selectedOptions[0]?.textContent || "";
}

// The options under the text box can be tucked away; the choice is remembered.
function setTools(open, remember = false) {
  elements.composerTools.classList.toggle("tools-closed", !open);
  elements.toolsArrow.setAttribute("aria-expanded", String(open));
  elements.toolsArrow.setAttribute("aria-label", open ? "Hide options" : "Show options");
  elements.toolsArrow.title = open ? "Hide options" : "Show options";
  if (!open) {
    document.getElementById("reply-options").hidden = true;
    elements.toggleOptions.setAttribute("aria-expanded", "false");
  }
  if (remember) localStorage.setItem("promptpilot.tools", open ? "shown" : "hidden");
}

function toolsAreOpen() {
  return !elements.composerTools.classList.contains("tools-closed");
}

function setMode(mode) {
  state.mode = ["prompt", "image", "chat"].includes(mode) ? mode : "prompt";
  document.querySelectorAll(".mode-chip").forEach((chip) => {
    const selected = chip.dataset.mode === state.mode;
    chip.classList.toggle("selected", selected);
    chip.setAttribute("aria-pressed", String(selected));
  });
  const generatingImage = state.mode === "chat" && state.output === "image";
  const generatingVoice = state.mode === "chat" && state.output === "voice";
  const generatingMedia = generatingImage || generatingVoice;
  elements.voiceOptions.classList.toggle("hidden", !generatingVoice);
  elements.composerModelField.classList.toggle("hidden", generatingMedia);
  elements.outputSwitch.classList.toggle("hidden", state.mode !== "chat");
  elements.outputSwitch.querySelector(`input[value="${state.output}"]`).checked = true;
  elements.imageOptions.classList.toggle("hidden", state.mode !== "image" && !generatingImage);
  elements.searchToggle.closest("label").classList.toggle("hidden", generatingMedia);
  // Image generation keeps Reply options so "Use my notes" can shape the picture.
  elements.toggleOptions.classList.toggle("hidden", generatingVoice);
  if (generatingVoice) document.getElementById("reply-options").hidden = true;
  elements.toggleOptions.setAttribute("aria-expanded", String(!document.getElementById("reply-options").hidden));
  const sendLabel = generatingImage ? "Generate image" : generatingVoice ? "Generate voice" : "Send message";
  if (elements.sendButton.classList.contains("is-stop")) elements.sendButton.dataset.label = sendLabel;
  else elements.sendButton.setAttribute("aria-label", sendLabel);
  elements.messageInput.placeholder = state.mode === "prompt" ? "Write a rough idea. I’ll turn it into a complete prompt…"
    : state.mode === "image" ? "Describe the image roughly. I’ll shape the image prompt…"
    : generatingImage ? "Paste an image prompt…"
    : generatingVoice ? "Type the words to speak, or put them in \"quotes\"…"
    : "Paste a prompt or ask anything. I’ll reply directly…";
}

function safeSourceUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

function safeAudioUrl(value) {
  return /^data:audio\/(mpeg|wav);base64,/.test(String(value)) ? value : "";
}

function safeImageUrl(value) {
  return /^(https:\/\/|data:image\/(png|jpeg|webp);base64,)/i.test(String(value)) ? value : "";
}

function imagePromptFrom(text) {
  const positive = text.match(/IMAGE PROMPT\s*:\s*([\s\S]*?)(?=\n\s*NEGATIVE PROMPT\s*:|$)/i)?.[1]?.trim();
  const negative = text.match(/NEGATIVE PROMPT\s*:\s*([\s\S]*)$/i)?.[1]?.trim();
  return `${positive || text.trim()}${negative && !/^none\.?$/i.test(negative) ? `\n\nAvoid: ${negative}` : ""}`;
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    throw new Error(`The server sent an unreadable reply (HTTP ${response.status}). Restart PromptPilot and try again.`);
  }
}

async function api(path, options = {}) {
  const response = await fetch(path, { headers: { "Content-Type": "application/json", ...(options.headers || {}) }, ...options });
  const result = await readJson(response);
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
  return result;
}

async function updateStatus() {
  try {
    const result = await api("/api/status");
    elements.providerStatus.textContent = result.key_configured ? `${providerInfo[result.provider]?.name || "Provider"} connected` : "API key needed";
    if (result.key_configured && result.provider) preferences.provider = result.provider;
    elements.providerSelect.value = preferences.provider;
    updateProviderFields();
    elements.keyState.textContent = result.key_configured ? "Key is active for this session" : "Key is not configured";
  } catch {
    elements.providerStatus.textContent = "Server unavailable";
  }
}

function compactTokens(value) {
  return new Intl.NumberFormat("en", {notation: "compact", maximumFractionDigits: 1}).format(value);
}

function describeModelLimits(model) {
  const limits = [];
  if (model.context_window) limits.push(`${compactTokens(model.context_window)} context (${Number(model.context_window).toLocaleString()} tokens${model.context_kind === "input" ? " input" : ""})`);
  if (model.max_output_tokens) limits.push(`${Number(model.max_output_tokens).toLocaleString()} max output`);
  if (model.tokens_per_day) limits.push(`${compactTokens(model.tokens_per_day)} tokens/day on Free Plan`);
  return limits.length ? " · " + limits.join(" · ") : " · Context varies or is unavailable";
}

async function loadModels(force = false) {
  const previous = preferences.model;
  elements.modelState.textContent = preferences.provider === "openrouter" ? "Loading free models from OpenRouter…" : `Loading models from ${providerInfo[preferences.provider]?.name || "provider"}…`;
  elements.refreshModels.disabled = true;
  try {
    const response = await fetch(`/api/models${force ? "?refresh=1" : ""}`, { cache: "no-store" });
    const result = await readJson(response);
    if (!response.ok) throw new Error(result.error || "Could not load models");
    elements.modelSelect.innerHTML = result.models.map((model) => `<option value="${esc(model.id)}" data-reasoning="${model.reasoning_supported}" data-top-p="${model.top_p_supported}" data-top-k="${model.top_k_supported}" data-vision="${model.vision_supported == null ? "unknown" : model.vision_supported}">${esc(model.name)}${model.id !== "openrouter/free" ? ` · ${esc(model.id)}` : ""}${esc(describeModelLimits(model))}${model.vision_supported ? " · image input" : ""}</option>`).join("");
    if (!result.models.some((model) => model.id === previous)) {
      preferences.model = preferences.provider === "openrouter" ? "openrouter/free" : (result.models[0]?.id || "");
    }
    if (preferences.model) localStorage.setItem("promptpilot.model", preferences.model);
    elements.modelSelect.value = preferences.model;
    elements.modelState.textContent = preferences.provider === "openrouter"
      ? (result.models.length > 1 ? `${result.models.length - 1} free text models available. Price is checked before each request.` : "Connect your API key to load free text models.")
      : `${result.models.length} free-tier text models. Use a key from a free account with billing disabled.`;
    updateModelBadge();
    syncComposerModel();
    return result.models.length > 0;
  } catch (error) {
    elements.modelState.textContent = `${error.message}.`;
    if (preferences.provider === "openrouter") {
      elements.modelSelect.innerHTML = '<option value="openrouter/free">OpenRouter · Free auto router</option>';
      preferences.model = "openrouter/free";
    } else {
      elements.modelSelect.innerHTML = '<option value="">No models returned</option>';
      preferences.model = "";
    }
    updateModelBadge();
    syncComposerModel();
    return false;
  } finally {
    elements.refreshModels.disabled = false;
  }
}

function updateProviderFields() {
  const provider = elements.providerSelect.value;
  document.getElementById("free-project-check").classList.toggle("hidden", provider === "openrouter" || provider === "custom");
  document.getElementById("custom-provider-fields").classList.toggle("hidden", provider !== "custom");
  const info = providerInfo[provider] || providerInfo.openrouter;
  elements.apiKeyLabel.textContent = info.keyLabel;
  elements.apiKey.placeholder = provider === "openrouter" ? "sk-or-v1-…" : (provider === "custom" ? "Paste your provider’s API key" : `Paste your ${info.name} key`);
  elements.providerHelp.textContent = provider === "openrouter"
    ? "Live text models are filtered to $0 input and output prices."
    : provider === "custom"
      ? "Your own OpenAI-compatible provider. PromptPilot cannot verify its prices, so charges may apply."
      : "Use a key from a Free Tier project or Free Plan organization with billing disabled.";
  elements.modelPriceNote.textContent = provider === "openrouter"
    ? "Only OpenRouter text models priced at $0 input and output are shown and checked before requests."
    : provider === "custom"
      ? "Models come from your provider. PromptPilot does not check their prices. Check your provider’s billing."
      : "Only supported free-tier text models are shown. Check your exact quota in the provider dashboard.";
  elements.providerKeyLink.classList.toggle("hidden", provider === "custom");
  const link = elements.providerKeyLink.querySelector("a");
  link.href = info.keyUrl || "#";
  link.textContent = `${info.name} API keys ↗`;
}

async function loadImageModels() {
  try {
    const result = await api("/api/image-models");
    const options = result.models.length
      ? result.models.map((model) => `<option value="${esc(model.id)}" data-reference="${model.supports_reference}">${esc(model.name)} · ${esc(model.id)}${model.supports_reference ? " · reference images" : ""}</option>`).join("")
      : `<option value="">${result.connected === false ? "Connect OpenRouter" : "No free image model right now"}</option>`;
    elements.imageModel.innerHTML = options;
    elements.imageModelSettings.innerHTML = options;
    const openRouterCount = result.models.filter((model) => model.id !== "pollinations/free").length;
    const usesPollinations = result.models[0]?.id === "pollinations/free";
    elements.imageModelState.textContent = openRouterCount
      ? `${openRouterCount} free OpenRouter image model${openRouterCount > 1 ? "s" : ""} (checked $0). The first one is used unless you pick another here.`
      : `${result.connected === false ? "OpenRouter is not connected" : "OpenRouter lists no $0 image model right now"}, so Pollinations is used: free, no key, small watermark. Your image prompt is sent to Pollinations.`;
    const note = elements.imageOptions.querySelector("small");
    if (note) note.textContent = usesPollinations ? "Free · Pollinations · your prompt (and matching notes, if “Use my notes” is on) is sent to pollinations.ai" : "Free · checked $0 OpenRouter model";
  } catch (error) {
    elements.imageModel.innerHTML = `<option value="">${esc(error.message)}</option>`;
    elements.imageModelSettings.innerHTML = `<option value="">${esc(error.message)}</option>`;
    elements.imageModelState.textContent = error.message;
  }
}

async function generateImage(index) {
  if (state.busy) return toast("Wait for the current reply to finish.");
  const message = state.messages[index];
  const model = elements.imageModel.value;
  if (!model) return toast("No free image model is available on OpenRouter right now. Connect OpenRouter in Settings, or try again later.", true);
  if (message.referenceImage && elements.imageModel.selectedOptions[0]?.dataset.reference === "false") return toast("This image model does not support reference images. Choose one marked “reference images”.", true);
  const button = elements.conversation.querySelector(`[data-generate-image="${index}"]`);
  if (button) { button.disabled = true; button.textContent = "Generating image…"; }
  setBusy(true, "Generating image…");
  try {
    const result = await api("/api/images", { method: "POST", body: JSON.stringify({ model, prompt: imagePromptFrom(message.content), aspect_ratio: elements.imageRatio.value, reference_image: message.referenceImage || "", use_context: elements.useNotesToggle.checked }) });
    message.imageUrl = result.url;
    message.imageCost = result.cost;
    saveMessages();
    renderMessages();
  } catch (error) {
    toast(error.message, true);
    if (button) { button.disabled = false; button.textContent = "Generate free image"; }
  } finally {
    setBusy(false);
  }
}

async function generateImageFromPrompt(promptText) {
  const model = elements.imageModel.value;
  const referenceImage = state.referenceImage;
  if (!model) return toast("No free image model is available on OpenRouter right now. Connect OpenRouter in Settings, or try again later.", true);
  if (referenceImage && elements.imageModel.selectedOptions[0]?.dataset.reference === "false") return toast("This image model does not support reference images. Choose one marked “reference images”.", true);
  state.messages.push({ role: "user", content: promptText, mode: "generate-image", ...(referenceImage ? { referenceImage } : {}) });
  elements.messageInput.value = "";
  fitComposer();
  saveMessages();
  renderMessages();
  setBusy(true, "Generating image…");
  try {
    const result = await api("/api/images", { method: "POST", body: JSON.stringify({ model, prompt: promptText, aspect_ratio: elements.imageRatio.value, reference_image: referenceImage, use_context: elements.useNotesToggle.checked }) });
    state.messages.push({ role: "assistant", content: `Image generated with ${model}.`, mode: "image-result", imageUrl: result.url, imageCost: result.cost });
    clearReferenceImage();
  } catch (error) {
    state.messages.push({ role: "assistant", content: `I couldn’t generate the image. ${error.message}` });
  } finally {
    saveMessages();
    renderMessages();
    setBusy(false);
  }
}

// Offline voice: Kokoro-82M (Apache-2.0) runs inside this browser through kokoro-js.
// It loads only when chosen; the ~80 MB model is downloaded once, then cached by the browser.
// The text never leaves this device.
const LOCAL_VOICE = "local:kokoro";
const KOKORO_VOICES = [
  ["af_heart", "Heart · US female"], ["af_bella", "Bella · US female"], ["af_nicole", "Nicole · US female"],
  ["am_michael", "Michael · US male"], ["am_fenrir", "Fenrir · US male"],
  ["bf_emma", "Emma · UK female"], ["bm_george", "George · UK male"],
];
let kokoroLoader = null;

function loadKokoro(onProgress) {
  if (!kokoroLoader) {
    kokoroLoader = import("https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm")
      .then(({ KokoroTTS }) => KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", {
        dtype: "q8",
        device: "wasm",
        progress_callback: (event) => kokoroLoader.onProgress?.(event),
      }))
      .catch((error) => { kokoroLoader = null; throw error; });
  }
  kokoroLoader.onProgress = onProgress;
  return kokoroLoader;
}

function wavDataUrl(samples, sampleRate) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (offset, value) => [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVE");
  text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true));
  const bytes = new Uint8Array(view.buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:audio/wav;base64,${btoa(binary)}`;
}

// Kokoro handles short passages best, so speak sentence-sized pieces and join them.
async function localVoice(text, voice) {
  const files = {};
  const tts = await loadKokoro((event) => {
    if (event.status !== "progress" || !event.total) return;
    files[event.file] = [event.loaded, event.total];
    const [loaded, total] = Object.values(files).reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
    elements.busyLabel.textContent = `Setting up the offline voice (one time, nothing is saved to Downloads)… ${Math.round((100 * loaded) / total)}%`;
  });
  elements.busyLabel.textContent = "Generating voice on this device…";
  const pieces = text.match(/[^.!?…\n]+[.!?…]*\s*/g)?.reduce((chunks, sentence) => {
    const last = chunks[chunks.length - 1];
    if (last != null && last.length + sentence.length <= 280) chunks[chunks.length - 1] = last + sentence;
    else chunks.push(sentence);
    return chunks;
  }, []).map((piece) => piece.trim()).filter(Boolean) || [text];
  const parts = [];
  let sampleRate = 24000;
  for (const piece of pieces) {
    const audio = await tts.generate(piece, { voice });
    sampleRate = audio.sampling_rate;
    parts.push(audio.audio, new Float32Array(Math.round(sampleRate * 0.12)));
  }
  const samples = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((offset, part) => { samples.set(part, offset); return offset + part.length; }, 0);
  return wavDataUrl(samples, sampleRate);
}

async function loadSpeechModels() {
  try {
    state.speechModels = (await api("/api/speech-models")).models;
  } catch {
    state.speechModels = [];
  }
  const selected = localStorage.getItem("promptpilot.speechModel") || "";
  elements.speechModel.innerHTML = '<option value="">Browser voice · free</option>'
    + `<option value="${LOCAL_VOICE}">Offline voice · Kokoro · free, downloadable</option>`
    + state.speechModels.map((model) => `<option value="${esc(model.id)}">${esc(model.name)}</option>`).join("");
  elements.speechModel.value = selected === LOCAL_VOICE || state.speechModels.some((model) => model.id === selected) ? selected : "";
  updateSpeechVoices();
}

function updateSpeechVoices() {
  if (elements.speechModel.value === LOCAL_VOICE) {
    elements.speechVoice.innerHTML = KOKORO_VOICES.map(([value, label]) => `<option value="${value}">${esc(label)}</option>`).join("");
    elements.speechVoiceLabel.classList.remove("hidden");
    elements.speechNote.textContent = "Runs in this browser · English voices · downloads an ~80 MB free model once · your text stays on this device";
    return;
  }
  const model = state.speechModels.find((item) => item.id === elements.speechModel.value);
  const browserVoices = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
  const options = model ? model.voices.map((voice) => [voice, voice]) : [["", "Default"], ...browserVoices.map((voice) => [voice.voiceURI, `${voice.name} · ${voice.lang}`])];
  elements.speechVoice.innerHTML = options.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join("");
  if (!model) elements.speechVoice.value = elements.voiceSelect.value;
  elements.speechVoiceLabel.classList.toggle("hidden", !options.length);
  elements.speechNote.textContent = model ? "Free AI voice · downloadable · text is sent to OpenRouter" : state.speechModels.length ? "Plays on this device" : "Plays on this device · connect OpenRouter for free AI voices";
}

// Words to speak: anything in "double quotes" (or “curly” / «guillemet» quotes) wins;
// otherwise the part after an instruction such as `voice banao: …`; otherwise the whole text.
function extractSpokenText(text) {
  const quoted = [...text.matchAll(/"([^"]+)"|“([^”]+)”|«([^»]+)»/g)]
    .map((match) => (match[1] || match[2] || match[3]).trim())
    .filter(Boolean);
  if (quoted.length) return quoted.join(" ");
  const instruction = text.match(/^[^:\n]{0,80}\b(say|speak|read|voice|audio|bolo|bol|boliye|bolna|parho|padho|awaz|awaaz|generate)\b[^:\n]*:\s*([\s\S]+)$/i);
  if (instruction) return instruction[2].trim();
  return text.trim();
}

async function generateVoice(text) {
  const replyTo = state.replyTo;
  // A change to an earlier voice keeps that voice's engine and speaker.
  const keep = replyTo?.voice ? replyTo : null;
  const model = keep ? keep.voiceModel : elements.speechModel.value;
  const voiceValue = keep ? keep.voiceName : elements.speechVoice.value;
  let spoken = replyTo ? "" : extractSpokenText(text);
  if (!replyTo && !spoken) return toast("Write the words to speak, for example: \"Welcome to PromptPilot\".", true);
  const voiceLabel = elements.speechVoice.selectedOptions[0]?.textContent || "Default";
  const sameLabel = (fallback) => (keep?.voiceLabel || fallback);
  state.messages.push({ role: "user", content: text, mode: "generate-voice", ...(replyTo ? { replyTo: { role: replyTo.role, text: replyTo.text } } : {}) });
  elements.messageInput.value = "";
  fitComposer();
  clearReply();
  saveMessages();
  renderMessages();
  if (replyTo) {
    setBusy(true, "Applying your change to the words…");
    try {
      spoken = await rewriteSpokenWords(replyTo.text, text);
      if (!spoken) throw new Error("The model returned no words.");
    } catch (error) {
      state.messages.push({ role: "assistant", content: `I couldn’t apply that change. ${error.message}` });
      saveMessages();
      renderMessages();
      setBusy(false);
      return;
    }
    setBusy(false);
  }
  if (!model) {
    // Browser voice: plays on this device from the voice card.
    if (!keep) elements.voiceSelect.value = voiceValue;
    state.messages.push({ role: "assistant", content: spoken, mode: "voice-result", voiceLabel: sameLabel(`Browser voice · ${voiceLabel}`), voiceURI: voiceValue });
    saveMessages();
    renderMessages();
    elements.chatView.classList.add("has-messages");
    speakAnswer(state.messages.length - 1);
    return;
  }
  setBusy(true, "Generating voice…");
  try {
    if (model === LOCAL_VOICE) {
      const voice = voiceValue || KOKORO_VOICES[0][0];
      const audioUrl = await localVoice(spoken, voice);
      state.messages.push({ role: "assistant", content: spoken, mode: "voice-result", audioUrl, voiceModel: model, voiceName: voice, voiceLabel: sameLabel(`Offline voice · Kokoro · ${elements.speechVoice.selectedOptions[0]?.textContent || voice}`) });
      return;
    }
    const result = await api("/api/speech", { method: "POST", body: JSON.stringify({ model, text: spoken, voice: voiceValue }) });
    state.messages.push({ role: "assistant", content: spoken, mode: "voice-result", audioUrl: result.audio_url, voiceModel: model, voiceName: voiceValue, voiceLabel: sameLabel(`AI voice · ${elements.speechModel.selectedOptions[0]?.textContent || model}`) });
  } catch (error) {
    state.messages.push({ role: "assistant", content: `I couldn’t generate the voice. ${error.message}` });
  } finally {
    saveMessages();
    renderMessages();
    setBusy(false);
  }
}

// Reads newline-delimited JSON from /api/chat and shows the reply while it is written.
// `progress.text` holds the reply so far, so a stopped reply can keep what was written.
async function streamChat(payload, { signal, progress = {} } = {}) {
  const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, stream: true }), signal });
  if (!(response.headers.get("Content-Type") || "").includes("ndjson")) {
    const result = await readJson(response);
    if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
    return result;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let bubble;
  let queued = false;
  const paint = () => {
    queued = false;
    if (!bubble?.isConnected) return;
    const box = elements.conversation;
    const follow = box.scrollHeight - box.scrollTop - box.clientHeight < 90;
    bubble.innerHTML = formatAnswer(text);
    if (follow) box.scrollTop = box.scrollHeight;
  };
  for (;;) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      if (!line) continue;
      const event = JSON.parse(line);
      if (event.error) throw new Error(event.error);
      if (event.done) return event.done;
      if (!bubble) {
        elements.busyState.classList.add("hidden");
        elements.conversation.insertAdjacentHTML("beforeend", '<article class="message-row assistant-row streaming"><div class="message-avatar assistant-avatar">✳</div><div class="message-body"><div class="message-meta"><strong>PromptPilot</strong></div><div class="message-content"></div></div></article>');
        bubble = elements.conversation.lastElementChild.querySelector(".message-content");
      }
      text += event.delta;
      progress.text = text;
      if (!queued) { queued = true; requestAnimationFrame(paint); }
    }
    if (done) throw new Error("The reply stopped before it finished. Try again.");
  }
}

// While a text reply streams, the send button becomes Stop (Esc works too).
function setBusy(busy, label = "", stoppable = false) {
  state.busy = busy;
  const stop = busy && stoppable;
  const button = elements.sendButton;
  if (stop && !button.classList.contains("is-stop")) {
    button.dataset.label = button.getAttribute("aria-label") || "Send message";
    button.innerHTML = '<span class="stop-icon" aria-hidden="true"></span>';
    button.setAttribute("aria-label", "Stop generating");
    button.title = "Stop generating (Esc)";
  } else if (!stop && button.classList.contains("is-stop")) {
    button.textContent = "↑";
    button.setAttribute("aria-label", button.dataset.label || "Send message");
    button.removeAttribute("title");
  }
  button.classList.toggle("is-stop", stop);
  button.disabled = busy && !stop;
  elements.conversation.querySelectorAll("[data-edit-index]").forEach((edit) => { edit.disabled = busy; });
  elements.busyLabel.textContent = label;
  elements.busyState.classList.toggle("hidden", !busy);
  if (busy) {
    elements.chatView.classList.add("has-messages");
    elements.conversation.scrollTop = elements.conversation.scrollHeight;
  } else {
    elements.messageInput.focus();
  }
}

function startVoiceInput() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) return toast("Voice input is not supported here. Use your system keyboard’s voice typing.", true);
  if (state.recognition) return state.recognition.stop();
  if (state.mode === "chat") setMode("prompt");
  const recognition = new Recognition();
  const voiceCodes = { English: "en-US", Urdu: "ur-PK", "Roman Urdu": "ur-PK", Hindi: "hi-IN", Arabic: "ar-SA", Punjabi: "pa-IN", Bengali: "bn-IN", Spanish: "es-ES", French: "fr-FR", German: "de-DE", Portuguese: "pt-BR", Chinese: "zh-CN", Japanese: "ja-JP" };
  const extraVoiceCodes = { pashto: "ps-AF", swahili: "sw-KE", italian: "it-IT", turkish: "tr-TR", persian: "fa-IR", farsi: "fa-IR", tamil: "ta-IN", telugu: "te-IN", nepali: "ne-NP", russian: "ru-RU", korean: "ko-KR", thai: "th-TH", dutch: "nl-NL", polish: "pl-PL", somali: "so-SO" };
  const customLanguage = elements.replyLanguageCustom.value.trim();
  const customLocale = /^[a-z]{2,3}(-[A-Z]{2})?$/.test(customLanguage) ? customLanguage : extraVoiceCodes[customLanguage.toLowerCase()];
  recognition.lang = voiceCodes[elements.replyLanguage.value] || (elements.replyLanguage.value === "custom" ? (customLocale || navigator.language) : navigator.language) || "en-US";
  recognition.interimResults = true;
  recognition.continuous = false;
  elements.voiceInput.classList.add("listening");
  elements.voiceInput.setAttribute("aria-label", "Listening");
  const originalText = elements.messageInput.value.trim();
  recognition.onresult = (event) => {
    let transcript = "";
    for (let i = 0; i < event.results.length; i++) transcript += event.results[i][0].transcript;
    elements.messageInput.value = `${originalText}${originalText ? " " : ""}${transcript}`;
    fitComposer();
  };
  recognition.onerror = (event) => toast(`Voice input: ${event.error}. You can edit the transcript before sending.`, true);
  const finish = () => { state.recognition = null; elements.voiceInput.classList.remove("listening"); elements.voiceInput.setAttribute("aria-label", "Speak your idea"); };
  recognition.onend = finish;
  try {
    recognition.start();
    state.recognition = recognition;
  } catch {
    finish();
    toast("Voice input could not start. Try again.", true);
  }
}

function formatUsage(usage) {
  const input = Number.isFinite(usage.input_tokens) ? usage.input_tokens : null;
  const output = Number.isFinite(usage.output_tokens) ? usage.output_tokens : null;
  const total = Number.isFinite(usage.total_tokens) ? usage.total_tokens : (input != null && output != null ? input + output : null);
  const fmt = (value) => value == null ? "not reported" : new Intl.NumberFormat().format(value);
  let text = `Tokens · input ${fmt(input)} · output ${fmt(output)} · total ${fmt(total)}`;
  const { used, windowSize, inputOnly } = contextUsage(usage);
  if (windowSize && total != null) {
    if (used != null) {
      text += ` · ${inputOnly ? "input context" : "context"} ${fmt(used)} / ${fmt(windowSize)} · remaining ${fmt(Math.max(0, windowSize - used))}`;
    }
  } else {
    text += " · context limit unavailable from provider";
  }
  return text;
}

function markSpeaking(index) {
  state.speakingIndex = index;
  elements.conversation.querySelectorAll("[data-voice-play]").forEach((button) => {
    const playing = Number(button.dataset.voicePlay) === index;
    button.closest(".voice-card")?.classList.toggle("playing", playing);
    button.setAttribute("aria-label", playing ? "Stop voice" : "Play voice");
    button.innerHTML = playing ? '<span class="stop-icon" aria-hidden="true"></span>' : '<span class="play-icon" aria-hidden="true"></span>';
  });
}

// Plays a message with the browser voice. Pressing the same voice card again stops it.
function speakAnswer(index) {
  if (!window.speechSynthesis) return toast("Speech output is unavailable in this browser", true);
  const message = state.messages[index];
  const answer = message?.content;
  if (!answer) return;
  const wasPlaying = state.speakingIndex === index;
  window.speechSynthesis.cancel();
  markSpeaking(null);
  if (wasPlaying) return;
  const utterance = new SpeechSynthesisUtterance(message.mode === "voice-result" ? answer : plainAnswer(answer));
  const selectedVoice = message.voiceURI ?? elements.voiceSelect.value;
  if (selectedVoice) utterance.voice = window.speechSynthesis.getVoices().find((voice) => voice.voiceURI === selectedVoice) || null;
  utterance.onend = utterance.onerror = () => { if (state.speakingIndex === index) markSpeaking(null); };
  markSpeaking(index);
  window.speechSynthesis.speak(utterance);
}

function loadBrowserVoices() {
  if (!window.speechSynthesis) return;
  const selected = localStorage.getItem("promptpilot.voice") || "";
  const voices = window.speechSynthesis.getVoices();
  elements.voiceSelect.innerHTML = '<option value="">Browser default voice · free</option>' + voices.map((voice) => `<option value="${esc(voice.voiceURI)}">${esc(voice.name)} · ${esc(voice.lang)}</option>`).join("");
  elements.voiceSelect.value = selected;
}

async function setReferenceImage(file) {
  if (!file) return;
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast("Choose a PNG, JPEG, or WebP image", true);
  try {
    const source = await createImageBitmap(file);
    const scale = Math.min(1, 1280 / Math.max(source.width, source.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
    state.referenceImage = canvas.toDataURL("image/jpeg", 0.82);
    elements.referencePreviewImage.src = state.referenceImage;
    elements.referencePreview.classList.remove("hidden");
  } catch {
    toast("Could not read that image", true);
  }
}

function clearReferenceImage() {
  state.referenceImage = "";
  elements.referenceImageInput.value = "";
  elements.referencePreviewImage.removeAttribute("src");
  elements.referencePreview.classList.add("hidden");
}

function updateModelBadge() {
  const selected = elements.modelSelect.selectedOptions[0]?.textContent || (preferences.provider === "openrouter" ? "OpenRouter · Free models" : providerInfo[preferences.provider].name);
  elements.modelPillName.textContent = selected.split(" · ")[0];
}

function savePreferences() {
  preferences.model = elements.modelSelect.value || (preferences.provider === "openrouter" ? "openrouter/free" : "");
  preferences.temperature = Number(elements.temperature.value);
  preferences.topP = Number(elements.topP.value);
  preferences.topK = Number(elements.topK.value);
  preferences.thinking = elements.thinkingLevel.value;
  preferences.systemInstructions = elements.systemInstructions.value.trim();
  localStorage.setItem("promptpilot.model", preferences.model);
  localStorage.setItem("promptpilot.temperature", String(preferences.temperature));
  localStorage.setItem("promptpilot.topP", String(preferences.topP));
  localStorage.setItem("promptpilot.topK", String(preferences.topK));
  localStorage.setItem("promptpilot.thinking", preferences.thinking);
  localStorage.setItem("promptpilot.systemInstructions", preferences.systemInstructions);
  elements.temperatureValue.textContent = preferences.temperature.toFixed(2);
  updateModelBadge();
}

function syncGenerationControls() {
  elements.temperature.value = String(preferences.temperature);
  elements.temperatureValue.textContent = preferences.temperature.toFixed(2);
  elements.topP.value = String(preferences.topP);
  elements.topPValue.textContent = preferences.topP.toFixed(2);
  elements.topK.value = String(preferences.topK);
  elements.topKValue.textContent = String(preferences.topK);
  elements.thinkingLevel.value = preferences.thinking;
}

const NO_VISION = "The selected text model does not accept image input. Choose a vision-capable model or remove the image.";
function acceptsImages() {
  return elements.modelSelect.selectedOptions[0]?.dataset.vision !== "false";
}

function stopReply() {
  state.controller?.abort();
}

// Called from the composer, or by submitEdit with { text, mode, referenceImage }.
async function sendMessage(options = {}) {
  const fromComposer = options.text == null;
  const text = fromComposer ? elements.messageInput.value.trim() : options.text;
  if (fromComposer && state.editing != null) {
    state.editing = null;
    renderMessages();
  }
  if (fromComposer && text === "/usage" && !state.busy) {
    const last = state.messages.findLast(message => message.usage);
    const content = last ? `${last.model || "Last model"} · ${formatUsage(last.usage)}` : "No model usage has been reported in this chat yet.";
    state.messages.push({role: "user", content: text}, {role: "assistant", content});
    elements.messageInput.value = "";
    saveMessages();
    renderMessages();
    elements.chatView.classList.add("has-messages");
    return;
  }
  const requestMode = fromComposer ? state.mode : options.mode;
  const referenceImage = fromComposer ? state.referenceImage : options.referenceImage;
  if ((!text && !referenceImage) || state.busy) return;
  if (fromComposer && state.mode === "chat" && state.output === "image") {
    if (!text) return toast("Paste an image prompt first.", true);
    return generateImageFromPrompt(text);
  }
  if (fromComposer && state.mode === "chat" && state.output === "voice") {
    if (!text) return toast("Type the text you want spoken.", true);
    return generateVoice(text);
  }
  if (referenceImage && !acceptsImages()) return toast(NO_VISION, true);
  const userText = text || "Use this image as a reference and help me create a prompt for it.";
  const replyTo = fromComposer ? state.replyTo : options.replyTo || null;
  state.messages.push({ role: "user", content: userText, mode: requestMode, ...(referenceImage ? { referenceImage } : {}), ...(replyTo ? { replyTo: { role: replyTo.role, text: replyTo.text } } : {}) });
  if (fromComposer) clearReply();
  const modelMessage = replyTo
    ? `Replying to this earlier ${replyTo.role === "user" ? "message of mine" : "answer of yours"}:\n"""${replyTo.text}"""\n\n${userText}`
    : userText;
  if (fromComposer) {
    elements.messageInput.value = "";
    elements.messageInput.style.height = "auto";
  }
  saveMessages();
  renderMessages();
  const controller = new AbortController();
  const progress = { text: "" };
  state.controller = controller;
  setBusy(true, elements.searchToggle.checked ? "Searching and shaping a clear answer…" : "Shaping a clear answer…", true);
  try {
    const result = await streamChat({
        message: modelMessage,
        reference_image: referenceImage,
        mode: requestMode,
        search_web: elements.searchToggle.checked,
        model: preferences.model,
        temperature: preferences.temperature,
        top_p: preferences.topP,
        top_k: preferences.topK,
        thinking_level: preferences.thinking,
        system_instructions: preferences.systemInstructions,
        reply_language: elements.replyLanguage.value === "custom" ? elements.replyLanguageCustom.value.trim() : elements.replyLanguage.value,
        use_context: elements.useNotesToggle.checked,
        messages: state.messages.slice(0, -1).filter(({ content }) => content).map(({ role, content }) => ({ role, content })),
    }, { signal: controller.signal, progress });
    state.messages.push({ role: "assistant", content: result.answer, sources: result.sources, model: result.model, mode: requestMode, usage: result.usage, ...(referenceImage ? { referenceImage } : {}) });
    if (fromComposer) clearReferenceImage();
    saveMessages();
    renderMessages();
  } catch (error) {
    if (error.name === "AbortError") {
      // Keep whatever was written before Stop; nothing is sent to the model after this.
      state.messages.push({ role: "assistant", content: progress.text, mode: requestMode, stopped: true });
    } else {
      state.messages.push({ role: "assistant", content: `I couldn’t finish that request. ${error.message}` });
    }
    saveMessages();
    renderMessages();
  } finally {
    if (state.controller === controller) state.controller = null;
    setBusy(false);
  }
}

elements.newChat.addEventListener("click", () => {
  if (state.busy) return;
  showView("assistant");
  resetDraft();
  state.chatId = null;
  state.messages = [];
  renderMessages();
  renderHistory();
  elements.chatView.classList.remove("has-messages");
  closeDrawer();
  elements.messageInput.focus();
});
elements.openStudio.addEventListener("click", () => {
  showView("studio");
  closeDrawer();
});
elements.openChat.addEventListener("click", () => {
  showView("assistant");
  closeDrawer();
  elements.messageInput.focus();
});
elements.sidebarClose.addEventListener("click", () => {
  setSidebar(false, true);
  elements.sidebarOpen.focus();
});
elements.sidebarOpen.addEventListener("click", () => {
  setSidebar(true, true);
  elements.sidebarClose.focus();
});
elements.sidebarBackdrop.addEventListener("click", () => setSidebar(false));
elements.sidebar.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && narrowScreen.matches && profileForm.hidden) {
    setSidebar(false);
    elements.sidebarOpen.focus();
  }
});
narrowScreen.addEventListener("change", () => setSidebar(preferredSidebar()));
let settingsTrigger;
function openSettings(event) {
  elements.displayName.value = localStorage.getItem("promptpilot.displayName") || "";
  settingsTrigger = event.currentTarget;
  elements.settingsModal.classList.remove("hidden");
  elements.closeSettings.focus();
}

function closeSettings() {
  elements.settingsModal.classList.add("hidden");
  settingsTrigger?.focus();
}

function renderProfile() {
  const name = localStorage.getItem("promptpilot.displayName") || "Guest";
  elements.profileName.textContent = name;
  elements.profileAvatar.textContent = Array.from(name)[0].toLocaleUpperCase();
}
const editProfile = document.getElementById("edit-profile");
const profileForm = document.getElementById("profile-form");
const sidebarName = document.getElementById("sidebar-name");

function toggleProfileEditor(open) {
  profileForm.hidden = !open;
  editProfile.setAttribute("aria-expanded", String(open));
  if (open) {
    sidebarName.value = localStorage.getItem("promptpilot.displayName") || "";
    sidebarName.focus();
    sidebarName.select();
  } else {
    editProfile.focus();
  }
}

editProfile.addEventListener("click", () => toggleProfileEditor(profileForm.hidden));
document.getElementById("cancel-profile").addEventListener("click", () => toggleProfileEditor(false));
profileForm.addEventListener("keydown", event => {
  if (event.key === "Escape") toggleProfileEditor(false);
});
profileForm.addEventListener("submit", event => {
  event.preventDefault();
  localStorage.setItem("promptpilot.displayName", sidebarName.value.trim());
  renderProfile();
  toggleProfileEditor(false);
});
renderProfile();
elements.topSettings.addEventListener("click", openSettings);
elements.closeSettings.addEventListener("click", closeSettings);
elements.settingsModal.addEventListener("click", (event) => {
  if (event.target === elements.settingsModal) closeSettings();
});
elements.settingsModal.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    closeSettings();
  } else if (event.key === "Tab") {
    const controls = [...elements.settingsModal.querySelectorAll("button, a[href], input, select, textarea, summary")]
      .filter((control) => !control.disabled && control.getClientRects().length
        && (!control.closest("details:not([open])") || control.matches("summary")));
    const boundary = event.shiftKey ? controls[0] : controls.at(-1);
    if (document.activeElement === boundary) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
    }
  }
});
elements.toggleKey.addEventListener("click", () => {
  const reveal = elements.apiKey.type === "password";
  elements.apiKey.type = reveal ? "text" : "password";
  elements.toggleKey.textContent = reveal ? "Hide" : "Show";
});
elements.saveKey.addEventListener("click", async () => {
  const confirmation = document.getElementById("free-project-confirm");
  const provider = elements.providerSelect.value;
  if (!elements.apiKey.value.trim()) {
    elements.keyState.textContent = "Paste your API key first.";
    elements.apiKey.focus();
    return;
  }
  const customBox = document.getElementById("custom-risk-confirm");
  const customUrl = document.getElementById("custom-base-url");
  if (provider === "custom") {
    if (!customUrl.value.trim()) {
      elements.keyState.textContent = "Enter your provider’s API base URL.";
      customUrl.focus();
      return;
    }
    if (!customBox.checked) {
      elements.keyState.textContent = "Confirm that this provider may charge you, then connect.";
      customBox.focus();
      return;
    }
  } else if (provider !== "openrouter" && !confirmation.checked) {
    elements.keyState.textContent = "Confirm your account is on the free tier, then connect.";
    confirmation.focus();
    return;
  }
  elements.saveKey.disabled = true;
  elements.providerSelect.disabled = true;
  elements.keyState.textContent = "Connecting and loading models…";
  try {
    await api("/api/settings", { method: "POST", body: JSON.stringify({ api_key: elements.apiKey.value, provider, free_project_confirmed: confirmation.checked, ...(provider === "custom" ? { base_url: customUrl.value, model: document.getElementById("custom-model").value, custom_risk_confirmed: customBox.checked } : {}) }) });
    preferences.provider = provider;
    const loaded = await loadModels(true);
    if (!loaded) {
      elements.keyState.textContent = elements.modelState.textContent;
      return;
    }
    elements.apiKey.value = "";
    localStorage.setItem("promptpilot.provider", provider);
    await updateStatus();
    elements.keyState.textContent = "Connected · " + (elements.modelSelect.selectedOptions[0]?.textContent.split(" · ")[0] || providerInfo[provider].name);
    void loadImageModels();
    void loadSpeechModels();
    elements.studioFrame.removeAttribute("src"); // Prompt Studio reloads its providers next time.
    toast("Provider connected. You can send a message.");
  } catch (error) {
    elements.keyState.textContent = error.message;
  } finally {
    elements.saveKey.disabled = false;
    elements.providerSelect.disabled = false;
  }
});
elements.apiKey.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !elements.saveKey.disabled) {
    event.preventDefault();
    elements.saveKey.click();
  }
});
elements.refreshModels.addEventListener("click", () => loadModels(true));
elements.providerSelect.addEventListener("change", () => {
  document.getElementById("free-project-confirm").checked = false;
  preferences.provider = elements.providerSelect.value;
  updateProviderFields();
  api("/api/provider", { method: "POST", body: JSON.stringify({ provider: preferences.provider }) })
    .then(async () => {
  document.getElementById("custom-risk-confirm").checked = false;
      localStorage.setItem("promptpilot.provider", preferences.provider);
      await loadModels(true);
      await loadImageModels();
    })
    .catch((error) => {
      elements.keyState.textContent = error.message;
      if (/connect this provider/i.test(error.message)) elements.keyState.textContent = "Add this provider’s API key below to load its model list.";
    });
});
elements.voiceInput.addEventListener("click", startVoiceInput);
elements.imageModel.addEventListener("change", () => { elements.imageModelSettings.value = elements.imageModel.value; });
elements.imageModelSettings.addEventListener("change", () => { elements.imageModel.value = elements.imageModelSettings.value; });
elements.refreshImageModels.addEventListener("click", loadImageModels);
elements.speechModel.addEventListener("change", () => {
  localStorage.setItem("promptpilot.speechModel", elements.speechModel.value);
  updateSpeechVoices();
});
elements.chatSearch.addEventListener("input", renderHistory);
for (const [button, target] of [[elements.railSearch, () => elements.chatSearch], [elements.railHistory, () => elements.historyList.querySelector("[data-chat-id]") || elements.chatSearch]]) {
  button.addEventListener("click", () => {
    setSidebar(true, true);
    target().focus();
  });
}
elements.attachImage.addEventListener("click", () => elements.referenceImageInput.click());
elements.referenceImageInput.addEventListener("change", () => setReferenceImage(elements.referenceImageInput.files?.[0]));
elements.removeReference.addEventListener("click", clearReferenceImage);
elements.voiceSelect.addEventListener("change", () => localStorage.setItem("promptpilot.voice", elements.voiceSelect.value));
if (window.speechSynthesis) {
  loadBrowserVoices();
  window.speechSynthesis.addEventListener("voiceschanged", () => {
    loadBrowserVoices();
    if (!elements.speechModel.value) updateSpeechVoices();
  });
}
elements.replyLanguage.value = preferences.replyLanguage;
elements.replyLanguageCustom.value = preferences.customLanguage;
elements.replyLanguageCustom.classList.toggle("hidden", preferences.replyLanguage !== "custom");
elements.replyLanguage.addEventListener("change", () => {
  preferences.replyLanguage = elements.replyLanguage.value;
  localStorage.setItem("promptpilot.replyLanguage", preferences.replyLanguage);
  elements.replyLanguageCustom.classList.toggle("hidden", preferences.replyLanguage !== "custom");
});
elements.replyLanguageCustom.addEventListener("input", () => {
  preferences.customLanguage = elements.replyLanguageCustom.value;
  localStorage.setItem("promptpilot.customLanguage", preferences.customLanguage);
});
// On unless this browser's user turned it off.
elements.useNotesToggle.checked = localStorage.getItem("promptpilot.useNotes") !== "off";
elements.useNotesToggle.addEventListener("change", () => {
  localStorage.setItem("promptpilot.useNotes", elements.useNotesToggle.checked ? "on" : "off");
  toast(elements.useNotesToggle.checked ? "Matching notes may be sent to the selected model" : "Saved notes will stay local for model requests");
});
document.getElementById("reset-generation").addEventListener("click", () => {
  Object.assign(preferences, generationDefaults);
  for (const key of Object.keys(generationDefaults)) localStorage.removeItem("promptpilot." + key);
  syncGenerationControls();
  toast("Generation defaults restored");
});
elements.savePreferences.addEventListener("click", () => {
  localStorage.setItem("promptpilot.displayName", elements.displayName.value.trim());
  renderProfile();
  savePreferences();
  closeSettings();
  toast("Assistant preferences saved on this computer");
});
elements.modelSelect.addEventListener("change", () => {
  preferences.model = elements.modelSelect.value;
  updateModelBadge();
  syncComposerModel();
  const model = elements.modelSelect.selectedOptions[0];
  const features = [];
  if (model?.dataset.reasoning === "true") features.push("reasoning");
  if (model?.dataset.topP === "true") features.push("Top-P");
  if (model?.dataset.topK === "true") features.push("Top-K");
  elements.modelState.textContent = preferences.provider === "openrouter"
    ? (features.length ? `Selected model supports: ${features.join(", ")}.` : "Model-specific reasoning, Top-P, or Top-K may be unsupported; unsupported controls are omitted.")
    : "Check your account’s actual free quota in the provider dashboard.";
});
elements.temperature.addEventListener("input", () => {
  elements.temperatureValue.textContent = Number(elements.temperature.value).toFixed(2);
});
elements.topP.addEventListener("input", () => { elements.topPValue.textContent = Number(elements.topP.value).toFixed(2); });
elements.topK.addEventListener("input", () => { elements.topKValue.textContent = elements.topK.value; });
document.querySelectorAll(".mode-chip").forEach((chip) => chip.addEventListener("click", () => setMode(chip.dataset.mode)));
elements.composerModel.addEventListener("change", () => {
  elements.modelSelect.value = elements.composerModel.value;
  elements.modelSelect.dispatchEvent(new Event("change"));
  localStorage.setItem("promptpilot.model", preferences.model);
});
elements.toolsArrow.addEventListener("click", () => setTools(!toolsAreOpen(), true));
elements.outputSwitch.addEventListener("change", (event) => {
  state.output = ["image", "voice"].includes(event.target.value) ? event.target.value : "text";
  localStorage.setItem("promptpilot.output", state.output);
  setMode("chat");
});
document.querySelectorAll(".suggestion").forEach((button) => button.addEventListener("click", () => {
  setMode(button.dataset.mode || "prompt");
  if (button.dataset.webSearch) elements.searchToggle.checked = true;
  elements.messageInput.value = button.dataset.prompt;
  elements.messageInput.focus();
  fitComposer();
}));
const replyOptions = document.getElementById("reply-options");
elements.toggleOptions.addEventListener("click", () => {
  replyOptions.hidden = !replyOptions.hidden;
  elements.toggleOptions.setAttribute("aria-expanded", String(!replyOptions.hidden));
});
elements.sendButton.addEventListener("click", () => (state.controller ? stopReply() : sendMessage()));
elements.messageInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    if (!state.controller) sendMessage();
  }
});
document.addEventListener("keydown", (event) => {
  const dialogOpen = document.querySelector("dialog[open]") || !elements.settingsModal.classList.contains("hidden");
  if (event.key === "Escape" && state.controller && !dialogOpen) {
    event.preventDefault();
    stopReply();
  }
});
elements.messageInput.addEventListener("input", fitComposer);

setSidebar(preferredSidebar());
setTools(localStorage.getItem("promptpilot.tools") !== "hidden");
// Deep links: ?view=studio (from /studio) and ?settings=1 (from inside Prompt Studio).
window.addEventListener("load", () => {
  const params = new URLSearchParams(location.search);
  if (!params.size) return;
  history.replaceState(null, "", location.pathname + location.hash);
  if (params.get("view") === "studio") showView("studio");
  if (params.has("settings")) elements.topSettings.click();
});

renderMessages();
renderHistory();
storeChats();
setMode("prompt");
elements.providerSelect.value = preferences.provider;
updateProviderFields();
syncGenerationControls();
elements.systemInstructions.value = preferences.systemInstructions;
if (state.messages.length) elements.chatView.classList.add("has-messages");
updateStatus().then(() => Promise.all([loadModels(), loadImageModels(), loadSpeechModels()]));

elements.replyChipClose.addEventListener("click", () => { clearReply(); elements.messageInput.focus(); });
elements.messageInput.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.replyTo && !state.controller) { event.preventDefault(); clearReply(); }
});
