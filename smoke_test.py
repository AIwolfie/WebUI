"""Optional browser regression test. Run python smoke_test.py with Playwright Chromium."""
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Thread

from playwright.sync_api import expect, sync_playwright
from server import LocalhostAIHandler


class Provider(BaseHTTPRequestHandler):
    mode = 'stream'
    release = Event()
    show_details = Event()
    finish_answer = Event()

    def do_GET(self):
        assert self.path.startswith('/v1/models')
        if self.mode == 'unavailable':
            self.send_error(404)
            return
        if self.headers.get('x-api-key'):
            assert self.headers['x-api-key'] == 'test-anthropic'
            assert self.headers['anthropic-version'] and not self.headers.get('Authorization')
            data = {'data': [{'id': 'claude-test'}], 'has_more': True, 'last_id': 'claude-test'}
            if 'after_id=claude-test' in self.path:
                data = {'data': [{'id': 'claude-second'}]}
        else:
            assert self.headers['Authorization'] == 'Bearer test-openai'
            data = {'data': [{'id': 'llama3'}, {'id': 'mistral'}, {'id': 'mistral'}]}
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert 'thinking' not in str(request['messages'])
        if self.path == '/v1/messages':
            assert self.headers['x-api-key'] == 'test-anthropic'
            assert self.headers['anthropic-version'] and not self.headers.get('Authorization')
            assert request['max_tokens'] > 0 and request['model'] == 'manual-chat'
            self.send_response(200)
            if request.get('stream'):
                self.send_header('Content-Type', 'text/event-stream')
                self.end_headers()
                self.wfile.write(b'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"Shared summary"}}\n\n')
                self.wfile.write(b'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Claude reply"}}\n\ndata: {"type":"message_stop"}\n\n')
            else:
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(b'{"content":[{"type":"text","text":"OK"}]}')
            return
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
        if self.mode == 'stream':
            self.show_details.wait(10)
            self.wfile.write(b'data: {"choices":[{"delta":{"reasoning_content":"Checking "}}]}\n\n')
            self.wfile.write(b'data: {"choices":[{"delta":{"reasoning":"<example>"}}]}\n\n')
            self.wfile.flush()
            self.finish_answer.wait(10)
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
    # Paired inline snippets used to trigger italics inside the parser's markers.
    snippets = '1. **Example**: `first_name`/`second_name` and `Ctrl+Alt+F1`\n2. `a`/`b`'
    rendered = page.evaluate("""async text => {
        const {renderMarkdown} = await import('./js/markdown.js');
        const el = document.createElement('div');
        el.innerHTML = renderMarkdown(text);
        return [...el.querySelectorAll('li code')].map(code => code.textContent);
    }""", snippets)
    assert rendered == ['first_name', 'second_name', 'Ctrl+Alt+F1', 'a', 'b']
    provider = start(Provider)
    click = page.click
    find = page.locator
    click('.quick-prompt-card')
    draft = page.input_value('#chat-input-textarea')
    click('#connect-provider')
    page.fill('#provider-api-key', 'test-openai')
    page.fill('#provider-base-url', provider + '/v1')
    page.press('#provider-base-url', 'Tab')
    expect(find('#discovered-models input')).to_have_count(2)
    find('#discovered-models input').last.check()
    page.fill('.model-name-input', 'custom')
    click('#btn-add-model-input')
    expect(find('.model-name-input')).to_have_count(2)
    find('.btn-remove-model').last.click()
    click('#btn-toggle-key-visibility')
    expect(find('#provider-api-key')).to_have_attribute('type', 'text')
    click('#btn-save-provider')
    expect(find('#chat-input-textarea')).to_have_value(draft)
    click('#btn-send-message')
    click('.thinking-panel summary')
    Provider.show_details.set()
    expect(find('.thinking-body')).to_have_text('Checking <example>')
    expect(find('.thinking-body')).to_be_visible()
    expect(find('.thinking-body example')).to_have_count(0)
    expect(find('.assistant-row .message-content-box')).to_be_empty()
    Provider.finish_answer.set()
    expect(find('.assistant-row strong')).to_have_text('world')
    expect(find('.thinking-body')).to_be_visible()
    click('.thinking-panel summary')
    expect(find('.thinking-body')).to_be_hidden()
    click('#model-selector-btn')
    find('.model-option').filter(has_text='mistral').click()
    Provider.mode = 'fail'
    click('.btn-regen-msg')
    expect(find('.toast-error')).to_be_visible()
    expect(find('.assistant-row strong')).to_have_text('world')
    Provider.mode = 'json'
    click('.btn-edit-msg')
    page.fill('.inline-edit-textarea', 'Edited')
    click('.btn-save-edit')
    expect(find('.assistant-row')).to_contain_text('Recovered')
    expect(find('.thinking-panel')).to_have_count(0)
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
    click('#connect-provider')
    click('[data-preset=anthropic]')
    expect(find('#provider-api-type')).to_have_value('anthropic')
    page.fill('#provider-base-url', provider)
    page.fill('#provider-api-key', 'test-anthropic')
    expect(find('#discovered-models input')).to_have_count(2)
    Provider.mode = 'unavailable'
    page.fill('.model-name-input', 'manual-chat')
    click('#fetch-models')
    expect(find('#model-status')).to_contain_text('404')
    expect(find('.model-name-input')).to_have_value('manual-chat')
    find('#discovered-models input').first.uncheck()
    click('#btn-test-connection')
    expect(find('#connection-test-result')).to_contain_text('Connection successful')
    click('#btn-save-provider')
    page.fill('#chat-input-textarea', 'Hello')
    click('#btn-send-message')
    expect(find('.assistant-row')).to_contain_text('Claude reply')
    page.reload()
    click('.thinking-panel summary')
    expect(find('.thinking-body')).to_have_text('Shared summary')
    click('#connect-provider')
    click('.btn-edit-provider')
    expect(find('#provider-api-type')).to_have_value('anthropic')
    expect(find('.model-name-input')).to_have_value('manual-chat')
    page.fill('#provider-base-url', 'https://example.invalid/v1')
    expect(find('#provider-api-key')).to_have_value('')
    assert not errors, errors


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        check(browser.new_page(viewport=dict(width=390, height=844)))
        browser.close()
        print('Browser smoke test passed')
