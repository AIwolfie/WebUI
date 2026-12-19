"""Optional browser regression test. Run python smoke_test.py with Playwright Chromium."""
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Thread

from playwright.sync_api import expect, sync_playwright
from server import LocalhostAIHandler


class Provider(BaseHTTPRequestHandler):
    mode = 'stream'
    release = Event()

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert self.path == '/v1/chat/completions'
        assert request['messages'][-1]['role'] == 'user'
        self.send_response(401 if self.mode == 'fail' else 200)
        if self.mode in ('json', 'fail'):
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(b'{"choices":[{"message":{"content":"Recovered"}}]}')
            return
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        self.wfile.write(b'data: {"choices":[{"delta":{"content":"Hello **world**"}}]}\n\n')
        self.wfile.flush()
        if self.mode == 'slow':
            self.release.wait(10)
        else:
            self.wfile.write(b'data: [DONE]')


def start(handler):
    server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
    Thread(target=server.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{server.server_port}'


def check(page):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(4000)
    page.goto(start(LocalhostAIHandler))
    provider = start(Provider)
    click = page.click
    find = page.locator
    click('.quick-prompt-card')
    draft = page.input_value('#chat-input-textarea')
    click('#connect-provider')
    click('[data-preset=ollama]')
    page.fill('#provider-base-url', provider + '/v1')
    click('#btn-add-model-input')
    expect(find('.model-name-input')).to_have_count(4)
    find('.btn-remove-model').last.click()
    click('#btn-toggle-key-visibility')
    expect(find('#provider-api-key')).to_have_attribute('type', 'text')
    click('#btn-save-provider')
    expect(find('#chat-input-textarea')).to_have_value(draft)
    click('#btn-send-message')
    expect(find('.assistant-row strong')).to_have_text('world')
    click('#model-selector-btn')
    find('.model-option').nth(1).click()
    Provider.mode = 'fail'
    click('.btn-regen-msg')
    expect(find('.toast-error')).to_be_visible()
    expect(find('.assistant-row strong')).to_have_text('world')
    Provider.mode = 'json'
    click('.btn-edit-msg')
    page.fill('.inline-edit-textarea', 'Edited')
    click('.btn-save-edit')
    expect(find('.assistant-row')).to_contain_text('Recovered')
    Provider.mode = 'slow'
    page.fill('#chat-input-textarea', 'Next')
    page.press('#chat-input-textarea', 'Enter')
    expect(find('.assistant-row strong')).to_have_text('world')
    click('#btn-stop-generation')
    expect(find('#btn-send-message')).to_be_visible()
    Provider.release.set()
    click('#btn-sidebar-toggle')
    click('#btn-new-chat')
    expect(find('.welcome')).to_be_visible()
    page.set_viewport_size(dict(width=1280, height=800))
    expect(find('.sidebar-chat-item')).to_have_count(1)
    click('.chat-item-text')
    page.reload()
    expect(find('.assistant-row strong')).to_have_text('world')
    expect(find('#model-selector-btn')).to_contain_text('mistral')
    click('#theme-toggle')
    expect(find('html')).to_have_attribute('data-theme', 'dark')
    click('#nav-settings-btn')
    click('[data-section=data]')
    assert page.evaluate("""async () => {
        const storage = await import('./js/storage.js');
        const before = storage.exportBackupJson();
        const invalid = storage.importBackupJson('{"providers":[],"chats":[null]}');
        return !invalid.success && storage.getProviders().length === 1 &&
          storage.importBackupJson(before).success && storage.getChats().length === 1;
    }""")
    click('#btn-clear-all-data')
    with page.expect_navigation():
        click('#btn-confirm-action')
    click('#btn-back-to-chat')
    expect(find('.welcome')).to_be_visible()
    expect(find('#connect-provider')).to_contain_text('Connect provider')
    assert not errors, errors


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        check(browser.new_page(viewport=dict(width=390, height=844)))
        browser.close()
        print('Browser smoke test passed')
