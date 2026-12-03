"use strict";

// Guided tour: an arrow flies to each control and explains it. It never clicks or sends anything.
(() => {
  const steps = [
    [".mode-row", "Pick a mode", "Generate replies, builds a prompt, or writes an image prompt."],
    ["#message-input", "Write here", "Type a rough idea or paste a ready prompt."],
    ["#tools-arrow", "Show or hide", "This arrow tucks these options away and brings them back."],
    ["#output-switch", "Text, Image or Voice", "Choose what Generate should make. Only free models are used."],
    [".search-toggle", "Web search", "Turn on for fresh answers with source links."],
    ["#toggle-options", "Reply options", "Choose the reply language or use your notes."],
    ["#composer-model", "Model", "Change the text model right here."],
    ["#send-button", "Go", "Send it. Enter works too. While a reply is written, this becomes Stop (or press Esc)."],
    ["#new-chat", "New chat", "Start fresh for a new topic. It saves tokens."],
    ["#chat-search", "Search", "Find an earlier chat by its name."],
    ["#history-list", "History", "Your earlier chats stay in this browser."],
    ["#context-meter", "Context window", "Shows how full this chat’s memory is."],
    ["#open-studio", "Prompt Studio", "Compare two models on the same prompt."],
    ["#top-settings", "Settings", "See which provider is connected. Keys are entered in the terminal, not here."],
    ["#sidebar-close", "Hide sidebar", "Hide it for more space. The same icon brings it back."],
  ];
  const trigger = document.getElementById("start-guide");
  const layer = document.getElementById("guide-layer");
  const ring = document.getElementById("guide-ring");
  const arrow = document.getElementById("guide-arrow");
  const bubble = document.getElementById("guide-bubble");
  const title = document.getElementById("guide-title");
  const text = document.getElementById("guide-text");
  const count = document.getElementById("guide-count");
  const back = document.getElementById("guide-back");
  const next = document.getElementById("guide-next");
  let active = [];
  let index = 0;
  let wasOpen = true;
  let hadTools = true;
  const shell = document.getElementById("assistant");
  const phone = window.matchMedia("(max-width: 680px)");

  const isShown = (element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
  };
  const find = (selector) => [...document.querySelectorAll(selector)].find(isShown);
  const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

  function place() {
    const [selector] = active[index];
    const target = find(selector);
    if (!target) return;
    const box = target.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    const height = window.innerHeight;
    const pad = 5;
    Object.assign(ring.style, {
      left: `${box.left - pad}px`, top: `${box.top - pad}px`,
      width: `${box.width + pad * 2}px`, height: `${box.height + pad * 2}px`,
    });
    // The arrow sits below the target when there is room, otherwise above it.
    const gap = 12;
    const arrowSize = 40;
    const needed = arrowSize + gap + bubble.offsetHeight + gap;
    const below = height - box.bottom >= needed || box.top < needed;
    const centre = clamp(box.left + box.width / 2, 24, width - 24);
    const arrowTop = clamp(below ? box.bottom + gap : box.top - gap - arrowSize, 4, height - arrowSize - 4);
    arrow.style.left = `${centre - arrowSize / 2}px`;
    arrow.style.top = `${arrowTop}px`;
    arrow.dataset.points = below ? "up" : "down";
    const bubbleTop = below ? arrowTop + arrowSize + 4 : arrowTop - bubble.offsetHeight - 4;
    bubble.style.left = `${clamp(centre - bubble.offsetWidth / 2, 10, width - bubble.offsetWidth - 10)}px`;
    bubble.style.top = `${clamp(bubbleTop, 8, height - bubble.offsetHeight - 8)}px`;
  }

  function show(position) {
    index = position;
    const [selector, heading, description] = active[index];
    // Open the sidebar only for steps inside it; on phones it would otherwise cover the page.
    const inSidebar = Boolean(document.querySelector(selector)?.closest(".sidebar"));
    setSidebar(inSidebar || (!phone.matches && wasOpen));
    find(selector)?.scrollIntoView({ block: "nearest" });
    title.textContent = heading;
    text.textContent = description;
    count.textContent = `${index + 1} / ${active.length}`;
    back.disabled = index === 0;
    next.textContent = index === active.length - 1 ? "Done" : "Next";
    place();
  }

  function start() {
    showView("assistant");
    hadTools = toolsAreOpen();
    setTools(true);
    // Launch point and sidebar state are read before anything moves.
    const from = trigger.getBoundingClientRect();
    wasOpen = sidebarIsOpen();
    shell.classList.add("guide-running");
    setSidebar(true);
    // Only explain controls that are on screen in the current mode and screen size.
    active = steps.filter(([selector]) => find(selector));
    if (!active.length) return;
    // Launch the arrow from the Guide button.
    layer.classList.add("guide-launching");
    layer.showModal();
    arrow.style.left = `${from.left + from.width / 2 - 20}px`;
    arrow.style.top = `${from.top}px`;
    arrow.getBoundingClientRect();
    layer.classList.remove("guide-launching");
    show(0);
    next.focus();
  }

  trigger.addEventListener("click", start);
  next.addEventListener("click", () => (index < active.length - 1 ? show(index + 1) : layer.close()));
  back.addEventListener("click", () => show(Math.max(0, index - 1)));
  document.getElementById("guide-close").addEventListener("click", () => layer.close());
  layer.addEventListener("close", () => {
    setTools(hadTools);
    setSidebar(phone.matches ? false : wasOpen);
    shell.classList.remove("guide-running");
    (sidebarIsOpen() ? trigger : document.getElementById("sidebar-open")).focus();
  });
  layer.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight" && index < active.length - 1) show(index + 1);
    if (event.key === "ArrowLeft" && index > 0) show(index - 1);
  });
  window.addEventListener("resize", () => { if (layer.open) place(); });
})();
