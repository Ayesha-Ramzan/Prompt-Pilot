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
};

const elements = Object.fromEntries([
  "composer-model", "composer-model-field", "composer-tools", "tools-arrow", "new-chat", "open-chat", "open-studio", "studio-frame", "sidebar", "sidebar-open", "sidebar-close", "sidebar-backdrop", "display-name", "profile-name", "profile-avatar", "top-settings", "chat-view", "history-list",
  "welcome", "conversation", "message-input", "send-button", "search-toggle", "busy-state",
  "busy-label", "settings-modal", "close-settings", "api-key", "toggle-key", "save-key", "key-state",
  "provider-status", "toast", "model-select", "refresh-models", "model-state", "thinking-level",
  "temperature", "temperature-value", "system-instructions", "save-preferences", "model-pill-name",
  "top-p", "top-p-value", "top-k", "top-k-value",
  "image-options", "image-model", "image-ratio", "voice-input", "reply-language", "reply-language-custom", "use-notes-toggle", "provider-select",
  "image-model-settings", "refresh-image-models", "image-model-state", "voice-select", "attach-image", "reference-image-input", "reference-preview", "reference-preview-image", "remove-reference",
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
  provider: ["google", "groq"].includes(localStorage.getItem("promptpilot.provider")) ? localStorage.getItem("promptpilot.provider") : "openrouter",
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
}

function formatInline(text) {
  const pattern = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|(?<!\*)\*([^*\n]+)\*(?!\*)/g;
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

function formatAnswer(text) {
  const blocks = [];
  let list;
  let code;
  const closeList = () => {
    if (list) blocks.push(`</${list}>`);
    list = undefined;
  };
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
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

function saveMessages() {
  if (!state.messages.length) return;
  const firstUser = state.messages.find((message) => message.role === "user")?.content || "New conversation";
  const existing = state.chats.find((chat) => chat.id === state.chatId);
  const record = {
    id: state.chatId || `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: existing?.title || firstUser.replace(/\s+/g, " ").slice(0, 54),
    pinned: Boolean(existing?.pinned),
    updated: Date.now(),
    messages: state.messages.slice(-40).map(({ imageUrl, imageCost, referenceImage, audioUrl, ...message }) =>
      (/^https:\/\//.test(imageUrl || "") && imageUrl.length < 2000 ? { ...message, imageUrl } : message)),
  };
  state.chatId = record.id;
  state.chats = [record, ...state.chats.filter((chat) => chat.id !== record.id)];
  const recent = state.chats.filter(chat => !chat.pinned).slice(0, 30);
  state.chats = state.chats.filter(chat => chat.pinned || recent.includes(chat));
  localStorage.setItem("promptpilot.chats", JSON.stringify(state.chats));
  localStorage.removeItem("promptpilot.messages");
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
  localStorage.setItem("promptpilot.chats", JSON.stringify(state.chats));
  localStorage.removeItem("promptpilot.messages");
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
  localStorage.setItem("promptpilot.chats", JSON.stringify(state.chats));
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
      <button type="button" class="message-action" data-copy-index="${index}" aria-label="Copy your message">▢ Copy</button>
      ${canEdit(message) ? `<button type="button" class="message-action" data-edit-index="${index}" aria-label="Edit your message" ${state.busy ? "disabled" : ""}>✎ Edit</button>` : ""}
    </div>`;
}

function renderMessages() {
  elements.welcome.classList.toggle("hidden", state.messages.length > 0);
  elements.conversation.innerHTML = state.messages.map((message, index) => `
    <article class="message-row ${message.role === "user" ? "user-row" : "assistant-row"}${state.editing === index ? " editing" : ""}">
      <div class="message-avatar ${message.role === "user" ? "user-avatar" : "assistant-avatar"}">${message.role === "user" ? "Y" : "✳"}</div>
      <div class="message-body"><div class="message-meta"><strong>${message.role === "user" ? "You" : "PromptPilot"}</strong>${message.mode === "prompt" ? '<span class="prompt-tag">PROMPT BUILDER</span>' : ""}${message.stopped ? '<span class="stopped-tag">STOPPED</span>' : ""}</div>
        ${state.editing === index ? "" : `<div class="message-content">${message.role === "assistant" ? (message.stopped && !message.content ? '<em class="stopped-note">You stopped this reply before any text arrived.</em>' : formatAnswer(message.content)) : esc(message.content)}</div>`}
        ${message.role === "user" ? userActions(message, index) : ""}
        ${message.sources?.length ? `<div class="source-list"><span class="source-heading">SOURCES · ${message.sources.length}</span>${message.sources.map((source, sourceIndex) => { const link = safeSourceUrl(source.url); const label = `<span class="source-number">S${sourceIndex + 1}</span><span><strong>${esc(source.title)}</strong><small>${esc(link ? link.hostname : "Link unavailable")}${link ? " ↗" : ""}</small></span>`; return link ? `<a class="source-card" href="${esc(link.href)}" target="_blank" rel="noreferrer">${label}</a>` : `<span class="source-card source-card-invalid">${label}</span>`; }).join("")}</div>` : ""}
        ${message.imageUrl ? `<div class="generated-image"><a href="${esc(safeImageUrl(message.imageUrl))}" target="_blank" rel="noreferrer"><img src="${esc(safeImageUrl(message.imageUrl))}" alt="Generated image"><span>Open / download image ↗</span></a>${message.imageCost != null ? `<small>Reported image cost: $${Number(message.imageCost).toFixed(4)}</small>` : ""}</div>` : ""}
        ${message.audioUrl ? `<div class="generated-audio"><audio controls src="${esc(safeAudioUrl(message.audioUrl))}"></audio><a href="${esc(safeAudioUrl(message.audioUrl))}" download="promptpilot-voice.${message.audioUrl.startsWith("data:audio/wav") ? "wav" : "mp3"}">Download audio</a></div>` : ""}
        ${message.role === "user" && message.referenceImage ? `<div class="reference-message"><img src="${esc(safeImageUrl(message.referenceImage))}" alt="Attached reference image"><small>Reference image</small></div>` : ""}
        ${message.role === "assistant" && message.usage ? `<div class="usage-line">${formatUsage(message.usage)}</div>` : ""}
        ${message.role === "assistant" && message.mode === "image" && !message.imageUrl ? `<button class="generate-image-button" data-generate-image="${index}">Generate free image</button>` : ""}
        ${message.role === "assistant" && message.content ? `<button class="speak-answer" data-speak-index="${index}">🔊 Read aloud</button>` : ""}
        ${message.role === "assistant" && message.content ? `<button class="copy-answer" data-copy-index="${index}">▢ Copy answer</button>` : ""}
      </div>
    </article>`).join("");
  elements.conversation.querySelectorAll("[data-copy-index]").forEach((button) => {
    button.addEventListener("click", async () => {
      const message = state.messages[Number(button.dataset.copyIndex)];
      try {
        await navigator.clipboard.writeText(message.content);
        toast(message.role === "user" ? "Message copied" : "Answer copied");
      } catch {
        toast("Could not copy. Select the text and copy it instead.", true);
      }
    });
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
  state.editing = null;
  state.messages = state.messages.slice(0, index);
  saveMessages();
  sendMessage({ text, mode: EDITABLE_MODES.has(original.mode) ? original.mode : state.mode, referenceImage: original.referenceImage || "" });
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
  elements.toggleOptions.classList.toggle("hidden", generatingMedia);
  if (generatingMedia) document.getElementById("reply-options").hidden = true;
  elements.toggleOptions.setAttribute("aria-expanded", String(!document.getElementById("reply-options").hidden));
  const sendLabel = generatingImage ? "Generate image" : generatingVoice ? "Generate voice" : "Send message";
  if (elements.sendButton.classList.contains("is-stop")) elements.sendButton.dataset.label = sendLabel;
  else elements.sendButton.setAttribute("aria-label", sendLabel);
  elements.messageInput.placeholder = state.mode === "prompt" ? "Write a rough idea. I’ll turn it into a complete prompt…"
    : state.mode === "image" ? "Describe the image roughly. I’ll shape the image prompt…"
    : generatingImage ? "Paste an image prompt…"
    : generatingVoice ? "Type the text you want spoken…"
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

async function api(path, options = {}) {
  const response = await fetch(path, { headers: { "Content-Type": "application/json", ...(options.headers || {}) }, ...options });
  const result = await response.json();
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
    const result = await response.json();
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
  document.getElementById("free-project-check").classList.toggle("hidden", provider === "openrouter");
  const info = providerInfo[provider] || providerInfo.openrouter;
  elements.apiKeyLabel.textContent = info.keyLabel;
  elements.apiKey.placeholder = provider === "openrouter" ? "sk-or-v1-…" : `Paste your ${info.name} key`;
  elements.providerHelp.textContent = provider === "openrouter"
    ? "Live text models are filtered to $0 input and output prices."
    : "Use a key from a Free Tier project or Free Plan organization with billing disabled.";
  elements.modelPriceNote.textContent = provider === "openrouter"
    ? "Only OpenRouter text models priced at $0 input and output are shown and checked before requests."
    : "Only supported free-tier text models are shown. Check your exact quota in the provider dashboard.";
  const link = elements.providerKeyLink.querySelector("a");
  link.href = info.keyUrl;
  link.textContent = `${info.name} API keys ↗`;
}

async function loadImageModels() {
  try {
    const result = await api("/api/image-models");
    const options = result.models.length
      ? result.models.map((model) => `<option value="${esc(model.id)}" data-reference="${model.supports_reference}">${esc(model.name)} · ${esc(model.id)}${model.supports_reference ? " · reference images" : ""}</option>`).join("")
      : '<option value="">Connect OpenRouter</option>';
    elements.imageModel.innerHTML = options;
    elements.imageModelSettings.innerHTML = options;
    elements.imageModelState.textContent = result.models.length
      ? `${result.models.length} free image model${result.models.length > 1 ? "s" : ""} (checked $0). Gemini and Groq have no free image models.`
      : "Connect OpenRouter to find free image models. Gemini and Groq have none.";
  } catch (error) {
    elements.imageModel.innerHTML = `<option value="">${esc(error.message)}</option>`;
    elements.imageModelSettings.innerHTML = `<option value="">${esc(error.message)}</option>`;
    elements.imageModelState.textContent = error.message;
  }
}

async function generateImage(index) {
  const message = state.messages[index];
  const model = elements.imageModel.value;
  if (!model) return toast("Choose an image model first", true);
  if (message.referenceImage && elements.imageModel.selectedOptions[0]?.dataset.reference === "false") return toast("This image model does not support reference images. Choose one marked “reference images”.", true);
  const button = elements.conversation.querySelector(`[data-generate-image="${index}"]`);
  if (button) { button.disabled = true; button.textContent = "Generating image…"; }
  try {
    const result = await api("/api/images", { method: "POST", body: JSON.stringify({ model, prompt: imagePromptFrom(message.content), aspect_ratio: elements.imageRatio.value, reference_image: message.referenceImage || "" }) });
    message.imageUrl = result.url;
    message.imageCost = result.cost;
    renderMessages();
  } catch (error) {
    toast(error.message, true);
    if (button) { button.disabled = false; button.textContent = "Generate free image"; }
  }
}

async function generateImageFromPrompt(promptText) {
  const model = elements.imageModel.value;
  const referenceImage = state.referenceImage;
  if (!model) return toast("Choose an image model first", true);
  if (referenceImage && elements.imageModel.selectedOptions[0]?.dataset.reference === "false") return toast("This image model does not support reference images. Choose one marked “reference images”.", true);
  state.messages.push({ role: "user", content: promptText, mode: "generate-image", ...(referenceImage ? { referenceImage } : {}) });
  elements.messageInput.value = "";
  fitComposer();
  saveMessages();
  renderMessages();
  setBusy(true, "Generating image…");
  try {
    const result = await api("/api/images", { method: "POST", body: JSON.stringify({ model, prompt: promptText, aspect_ratio: elements.imageRatio.value, reference_image: referenceImage }) });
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

async function loadSpeechModels() {
  try {
    state.speechModels = (await api("/api/speech-models")).models;
  } catch {
    state.speechModels = [];
  }
  const selected = localStorage.getItem("promptpilot.speechModel") || "";
  elements.speechModel.innerHTML = '<option value="">Browser voice · free</option>' + state.speechModels.map((model) => `<option value="${esc(model.id)}">${esc(model.name)}</option>`).join("");
  elements.speechModel.value = state.speechModels.some((model) => model.id === selected) ? selected : "";
  updateSpeechVoices();
}

function updateSpeechVoices() {
  const model = state.speechModels.find((item) => item.id === elements.speechModel.value);
  const browserVoices = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
  const options = model ? model.voices.map((voice) => [voice, voice]) : [["", "Default"], ...browserVoices.map((voice) => [voice.voiceURI, `${voice.name} · ${voice.lang}`])];
  elements.speechVoice.innerHTML = options.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join("");
  if (!model) elements.speechVoice.value = elements.voiceSelect.value;
  elements.speechVoiceLabel.classList.toggle("hidden", !options.length);
  elements.speechNote.textContent = model ? "Free AI voice · downloadable · text is sent to OpenRouter" : state.speechModels.length ? "Plays on this device" : "Plays on this device · connect OpenRouter for free AI voices";
}

async function generateVoice(text) {
  const model = elements.speechModel.value;
  state.messages.push({ role: "user", content: text, mode: "generate-voice" });
  elements.messageInput.value = "";
  fitComposer();
  saveMessages();
  renderMessages();
  if (!model) {
    // Browser voice: speak the user's own text; "Read aloud" replays it.
    elements.voiceSelect.value = elements.speechVoice.value;
    state.messages.push({ role: "assistant", content: text, mode: "voice-result" });
    saveMessages();
    renderMessages();
    elements.chatView.classList.add("has-messages");
    speakAnswer(state.messages.length - 1);
    return;
  }
  setBusy(true, "Generating voice…");
  try {
    const result = await api("/api/speech", { method: "POST", body: JSON.stringify({ model, text, voice: elements.speechVoice.value }) });
    state.messages.push({ role: "assistant", content: text, mode: "voice-result", audioUrl: result.audio_url });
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
    const result = await response.json();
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
  recognition.onend = () => { elements.voiceInput.classList.remove("listening"); elements.voiceInput.setAttribute("aria-label", "Speak your idea"); };
  recognition.start();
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

function speakAnswer(index) {
  if (!window.speechSynthesis) return toast("Speech output is unavailable in this browser", true);
  const answer = state.messages[index]?.content;
  if (!answer) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(answer);
  const selectedVoice = elements.voiceSelect.value;
  if (selectedVoice) utterance.voice = window.speechSynthesis.getVoices().find((voice) => voice.voiceURI === selectedVoice) || null;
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
  if (referenceImage && elements.modelSelect.selectedOptions[0]?.dataset.vision === "false") return toast("The selected text model does not accept image input. Choose a vision-capable model or remove the image.", true);
  const userText = text || "Use this image as a reference and help me create a prompt for it.";
  state.messages.push({ role: "user", content: userText, mode: requestMode, ...(referenceImage ? { referenceImage } : {}) });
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
        message: userText,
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
  if (provider !== "openrouter" && !confirmation.checked) {
    elements.keyState.textContent = "Confirm your account is on the free tier, then connect.";
    confirmation.focus();
    return;
  }
  elements.saveKey.disabled = true;
  elements.providerSelect.disabled = true;
  elements.keyState.textContent = "Connecting and loading models…";
  try {
    await api("/api/settings", { method: "POST", body: JSON.stringify({ api_key: elements.apiKey.value, provider, free_project_confirmed: confirmation.checked }) });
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
elements.useNotesToggle.addEventListener("change", () => {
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
localStorage.setItem("promptpilot.chats", JSON.stringify(state.chats));
setMode("prompt");
elements.providerSelect.value = preferences.provider;
updateProviderFields();
syncGenerationControls();
elements.systemInstructions.value = preferences.systemInstructions;
if (state.messages.length) elements.chatView.classList.add("has-messages");
updateStatus().then(() => Promise.all([loadModels(), loadImageModels(), loadSpeechModels()]));
