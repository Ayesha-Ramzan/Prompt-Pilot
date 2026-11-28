"""Critical user journeys in a real browser, from the UI down to the Python server."""
import base64
import re

import pytest
from playwright.sync_api import expect, sync_playwright

import app

PNG = "data:image/png;base64," + base64.b64encode(
    base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")).decode()


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as playwright:
        # Uses the installed Google Chrome; set channel=None after `playwright install chromium`.
        instance = playwright.chromium.launch(channel="chrome")
        yield instance
        instance.close()


@pytest.fixture
def open_page(browser, server):
    """open_page(width, height) -> a page that fails the test on any console error or uncaught exception."""
    contexts, problems = [], []

    def start(width=1280, height=800, path="/#assistant", allow=()):
        context = browser.new_context(viewport={"width": width, "height": height})
        contexts.append(context)

        def route(request_route):
            url = request_route.request.url
            if url.startswith(server) or url.startswith("data:"):
                return request_route.continue_()
            return request_route.abort()

        context.route("**/*", route)
        page = context.new_page()
        page.set_default_timeout(5000)

        def console(message):
            if message.type == "error" and not any(text in message.text for text in allow):
                problems.append(message.text)

        page.on("console", console)
        page.on("pageerror", lambda error: problems.append(str(error)))
        page.goto(server + path)
        page.wait_for_load_state("networkidle")
        return page

    yield start
    for context in contexts:
        context.close()
    assert problems == [], "browser errors: " + " | ".join(problems)


def send(page, text):
    page.locator("#message-input").fill(text)
    page.locator("#send-button").click()


def replies(page):
    return page.locator(".assistant-row .message-content")


def new_chat(page):
    page.locator("#new-chat").click()


# --- core journeys ---------------------------------------------------------------------------

def test_send_a_message_and_keep_it_after_reload(open_page, provider):
    page = open_page()
    send(page, "bakery email")
    expect(replies(page).last).to_contain_text("Fake answer.")
    assert provider.calls[-1][-1]["content"] == "bakery email"
    page.reload()
    expect(replies(page).last).to_contain_text("Fake answer.")


def test_server_error_is_shown_and_the_app_stays_usable(open_page, provider):
    provider.error = RuntimeError("Add your provider API key in Settings.")
    page = open_page(allow=("502",))
    send(page, "hello")
    expect(replies(page).last).to_contain_text("Add your provider API key")
    expect(page.locator("#send-button")).to_be_enabled()


def test_non_json_error_page_gives_a_readable_message(open_page):
    page = open_page(allow=("500",))
    page.route("**/api/chat", lambda r: r.fulfill(status=500, body="<html>boom</html>", content_type="text/html"))
    send(page, "hello")
    expect(replies(page).last).to_contain_text("500")
    expect(replies(page).last).not_to_contain_text("Unexpected token")


def test_connect_key_in_settings(open_page, monkeypatch):
    monkeypatch.setattr(app, "list_free_models", lambda force_refresh=False: [{"id": "x/y:free", "name": "Test model"}])
    monkeypatch.setattr(app, "list_free_media", lambda kind: [])
    page = open_page()
    page.locator("#top-settings").click()
    page.locator("#save-key").click()
    expect(page.locator("#key-state")).to_contain_text("Paste your API key")
    page.locator("#api-key").fill("test-key-value")
    page.locator("#save-key").click()
    expect(page.locator("#key-state")).to_contain_text("Connected")
    expect(page.locator("#api-key")).to_have_value("")
    assert "test-key-value" not in page.evaluate("JSON.stringify(localStorage)")


def test_model_and_user_html_is_never_executed(open_page, provider):
    attack = '<img src=x onerror="window.hacked=1">'
    provider.answer = attack + " **bold**"
    page = open_page()
    send(page, attack)
    expect(replies(page).last).to_contain_text("<img")
    assert page.evaluate("window.hacked") is None
    assert page.locator(".conversation img").count() == 0


def test_stop_keeps_the_partial_reply(open_page, provider):
    provider.answer, provider.delay = "word " * 60, 0.05
    page = open_page()
    send(page, "long story")
    expect(page.locator(".streaming")).to_contain_text("word")
    page.locator("#send-button").click()
    expect(page.locator(".stopped-tag")).to_be_visible()
    expect(page.locator("#send-button")).to_have_attribute("aria-label", "Send message")


# --- data must not be lost or leak between chats ----------------------------------------------

def test_full_browser_storage_does_not_break_chat(open_page):
    page = open_page()
    page.evaluate("""() => { const real = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) {
          if (k === 'promptpilot.chats') throw new DOMException('full', 'QuotaExceededError');
          return real.call(this, k, v); }; }""")
    send(page, "hello")
    expect(replies(page).last).to_contain_text("Fake answer.")
    expect(page.locator("#send-button")).to_be_enabled()


def test_reply_and_edit_state_do_not_follow_into_another_chat(open_page, provider):
    page = open_page()
    send(page, "first chat secret")
    expect(replies(page).last).to_contain_text("Fake answer.")
    page.locator(".assistant-row .reply-answer").click()
    expect(page.locator("#reply-chip")).to_be_visible()
    new_chat(page)
    expect(page.locator("#reply-chip")).to_be_hidden()
    send(page, "second chat")
    expect(replies(page).last).to_contain_text("Fake answer.")
    assert provider.calls[-1][-1]["content"] == "second chat"


def test_blocked_edit_does_not_delete_the_conversation(open_page):
    page = open_page()
    send(page, "one")
    expect(replies(page)).to_have_count(1)
    send(page, "two")
    expect(replies(page)).to_have_count(2)
    page.evaluate("""() => { state.messages[0].referenceImage = 'data:image/png;base64,AAAA';
        document.querySelector('#model-select').selectedOptions[0].dataset.vision = 'false'; }""")
    page.locator('[data-edit-index="0"]').click()
    page.locator('[data-edit-input="0"]').fill("changed")
    page.locator('[data-edit-send="0"]').click()
    expect(page.locator("#toast")).to_contain_text("does not accept image input")
    assert page.evaluate("state.messages.length") == 4  # the data, not only what is still on screen


def generate_image(page, monkeypatch):
    monkeypatch.setattr(app, "call_pollinations_image", lambda prompt, ratio: {"url": PNG, "cost": 0})
    page.locator('.mode-chip[data-mode="chat"]').click()
    page.locator('#output-switch label:has(input[value="image"])').click()
    send(page, "a kite")
    expect(page.locator(".generated-image img")).to_be_visible()


def test_generated_image_survives_switching_chats(open_page, monkeypatch):
    page = open_page()
    generate_image(page, monkeypatch)
    new_chat(page)
    page.locator(".history-item", has_text="a kite").click()
    expect(page.locator(".generated-image img")).to_be_visible()
    page.reload()  # media is too big for browser storage: say so instead of showing nothing
    expect(page.locator(".media-missing")).to_be_visible()


def test_image_button_under_a_prompt_blocks_a_second_request(open_page, provider, monkeypatch):
    import time
    provider.answer = "IMAGE PROMPT: a kite"
    monkeypatch.setattr(app, "call_pollinations_image", lambda p, r: (time.sleep(1), {"url": PNG, "cost": 0})[1])
    page = open_page()
    page.locator('.mode-chip[data-mode="image"]').click()
    send(page, "kite")
    page.locator(".generate-image-button").click()
    expect(page.locator("#send-button")).to_be_disabled()
    expect(page.locator(".generated-image img")).to_be_visible()
    expect(page.locator("#send-button")).to_be_enabled()


def test_pressing_the_microphone_twice_does_not_crash(open_page):
    page = open_page()
    page.evaluate("""() => { let running = false;
        window.SpeechRecognition = window.webkitSpeechRecognition = class {
          start() { if (running) throw new DOMException('already started', 'InvalidStateError'); running = true; }
          stop() { running = false; this.onend?.(); } }; }""")
    page.locator("#voice-input").click()
    page.locator("#voice-input").click()
    expect(page.locator("#voice-input")).not_to_have_class(re.compile("listening"))


def test_prompt_studio_compares_two_models(open_page, monkeypatch):
    monkeypatch.setattr(app, "list_models", lambda force_refresh=False, connection=None: [{"id": "x/y:free", "name": "Test"}])
    monkeypatch.setattr(app, "_provider_keys", {"openrouter": "test"})
    page = open_page(path="/static/studio.html")
    for field in page.locator("#variables input").all():
        field.fill("tea")
    page.locator("#run-models").click()
    expect(page.locator("#status")).to_have_text("Comparison complete.")
    expect(page.locator("#results pre")).to_have_count(2)


# --- layout ----------------------------------------------------------------------------------

def unreachable(page, selectors):
    """Selectors whose centre is off screen or covered by another element."""
    return page.evaluate("""(selectors) => selectors.filter((s) => {
        const el = document.querySelector(s); if (!el) return true;
        const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        if (!r.width || x < 0 || y < 0 || x > innerWidth || y > innerHeight) return true;
        const top = document.elementFromPoint(x, y); return !(top && (el === top || el.contains(top) || top.contains(el)));
    })""", selectors)


def overflow(page):
    return page.evaluate("document.documentElement.scrollWidth - innerWidth")


@pytest.mark.parametrize("width, height", [(320, 568), (390, 844), (768, 1024), (1440, 900)])
def test_main_controls_are_reachable(open_page, width, height):
    page = open_page(width, height)
    send(page, "a fairly long message " * 8)
    expect(replies(page).last).to_contain_text("Fake answer.")
    assert overflow(page) <= 0
    assert unreachable(page, ["#message-input", "#send-button", "#sidebar-open" if width <= 680 else "#new-chat",
                              "#toggle-options", ".mode-chip"]) == []
    page.locator("#toggle-options").click()
    assert unreachable(page, ["#use-notes-toggle + span", "#send-button"]) == []


@pytest.mark.parametrize("width, height", [(320, 568), (390, 844)])
def test_mobile_drawer_and_settings(open_page, width, height):
    page = open_page(width, height)
    page.locator("#sidebar-open").click()
    page.wait_for_timeout(500)
    assert unreachable(page, ["#new-chat", "#top-settings"]) == []
    page.locator("#top-settings").click()
    assert unreachable(page, ["#close-settings", "#api-key"]) == []
    page.locator("#save-key").scroll_into_view_if_needed()
    assert unreachable(page, ["#save-key"]) == []
    assert overflow(page) <= 0


def test_mobile_prompt_studio_has_no_sideways_scroll(open_page):
    page = open_page(320, 640, path="/static/studio.html")
    assert overflow(page) <= 0
    page.locator("#run-models").scroll_into_view_if_needed()
    assert unreachable(page, ["#run-models"]) == []
