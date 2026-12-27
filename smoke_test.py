"""Optional browser regression test. Run python smoke_test.py with Playwright Chromium."""
import json
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Thread

from playwright.sync_api import expect, sync_playwright
from server import LocalhostAIHandler


class Provider(BaseHTTPRequestHandler):
    last_request = None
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
            data = {'data': [{'id': 'llama3'}, {'id': 'mistral'}, {'id': 'mistral'},
                             {'id': 'gpt-5.4'}, {'id': 'demo', 'reasoning': {
                                 'mandatory': True, 'supported_efforts': ['high', 'low']}}]}
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        Provider.last_request = request
        assert 'thinking' not in str(request['messages'])
        if self.path == '/v1/messages':
            assert self.headers['x-api-key'] == 'test-anthropic'
            assert self.headers['anthropic-version'] and not self.headers.get('Authorization')
            assert request['max_tokens'] > 0 and request['model'] == 'claude-sonnet-4-6'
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


def check_reasoning_profiles(page):
    # Exercise provider-specific request fields without contacting any endpoint.
    cases = [
        ('openai', 'gpt-5.4', 'auto', 'medium', {}),
        ('openai', 'gpt-4o', 'on', 'high', {}),
        ('openai', 'o3-mini', 'off', 'low', {}),
        ('openai', 'gpt-oss:20b', 'on', 'low', {'reasoning_effort': 'low'}),
        ('openai', 'qwen3:8b', 'off', None, {'reasoning_effort': 'none'}),
        ('openai', 'deepseek-v4-flash', 'on', 'high',
         {'thinking': {'type': 'enabled'}, 'reasoning_effort': 'high'}),
        ('anthropic', 'claude-sonnet-4-6', 'off', 'medium', {'thinking': {'type': 'disabled'}}),
        ('anthropic', 'claude-sonnet-4-5-20250929', 'on', 'high',
         {'thinking': {'type': 'enabled', 'budget_tokens': 4096}, 'max_tokens': 8192}),
    ]
    for api_type, model, mode, effort, expected in cases:
        actual = page.evaluate("""async ([apiType, model, mode, effort]) => {
            const { reasoningPreference, applyReasoning } = await import('./js/reasoning.js');
            const provider = {id: 'example', apiType, baseUrl: 'http://localhost:11434/v1'};
            const key = JSON.stringify([provider.id, model]);
            const pref = reasoningPreference(provider, model, {[key]: {mode, effort}});
            const payload = {max_tokens: 4096};
            applyReasoning(payload, pref);
            return payload;
        }""", [api_type, model, mode, effort])
        assert actual == {'max_tokens': 4096, **expected}, (model, actual)


def check(page):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(4000)
    page.goto(start(LocalhostAIHandler))
    check_reasoning_profiles(page)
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
    expect(find('#discovered-models input')).to_have_count(4)
    for option in find('#discovered-models input').all():
        option.check()
    page.fill('.model-name-input', 'custom')
    click('#btn-add-model-input')
    expect(find('.model-name-input')).to_have_count(2)
    find('.btn-remove-model').last.click()
    click('#btn-toggle-key-visibility')
    expect(find('#provider-api-key')).to_have_attribute('type', 'text')
    click('#btn-save-provider')
    expect(find('#chat-input-textarea')).to_have_value(draft)
    expect(find('#thinking-control')).to_be_hidden()
    click('#btn-send-message')
    click('.thinking-panel summary')
    Provider.show_details.set()
    expect(find('.thinking-body')).to_have_text('Checking <example>')
    expect(find('.thinking-body')).to_be_visible()
    expect(find('.thinking-body example')).to_have_count(0)
    expect(find('.assistant-row .message-content-box')).to_be_empty()
    Provider.finish_answer.set()
    expect(find('.assistant-row strong')).to_have_text('world')
    assert 'reasoning_effort' not in Provider.last_request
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
    Provider.mode = 'stream'

    def select_model(name):
        click('#model-selector-btn')
        find('.model-option').filter(has_text=name).click()

    def choose(selector):
        click('#thinking-control')
        click(selector)
        page.keyboard.press('Escape')

    select_model('gpt-5.4')
    expect(find('#thinking-control')).to_contain_text('Auto')
    choose('[data-effort=high]')
    page.reload()
    expect(find('#thinking-control')).to_contain_text('High')
    click('.btn-regen-msg')
    expect(find('.assistant-row strong')).to_have_text('world')
    assert Provider.last_request['reasoning_effort'] == 'high'
    choose('#thinking-options [data-mode=off]')
    page.fill('#chat-input-textarea', 'Brief reply')
    click('#btn-send-message')
    expect(find('.assistant-row strong')).to_have_count(2)
    assert Provider.last_request['reasoning_effort'] == 'none'
    expect(find('.assistant-row').last.locator('.thinking-panel')).to_have_count(0)
    select_model('demo')
    click('#thinking-control')
    expect(find('#thinking-options [data-mode=off]')).to_be_hidden()
    expect(find('[data-effort=medium]')).to_be_hidden()
    click('[data-effort=low]')
    page.keyboard.press('Escape')
    page.fill('#chat-input-textarea', 'Hello')
    click('#btn-send-message')
    expect(find('.assistant-row strong')).to_have_count(3)
    assert Provider.last_request['reasoning'] == {'effort': 'low'}
    select_model('gpt-5.4')
    expect(find('#thinking-control')).to_contain_text('Off')
    choose('#thinking-options [data-mode=on]')
    expect(find('#thinking-control')).to_contain_text('High')
    select_model('mistral')
    expect(find('#thinking-control')).to_be_hidden()
    image = dict(name='workspace.png', mimeType='image/png',
                 buffer=(Path(__file__).parent / 'docs' / 'workspace.png').read_bytes())
    pdf = dict(name='example.pdf', mimeType='application/pdf', buffer=b'%PDF-1.4\n%%EOF')
    notes = dict(name='notes.csv', mimeType='text/csv', buffer=b'item,count\nblue,12')
    page.set_input_files('#chat-files', image)
    expect(find('#file-status')).to_contain_text('not supported')
    expect(find('#draft-files .file-chip')).to_have_count(0)
    page.set_input_files('#chat-files', dict(name='large.txt', mimeType='text/plain', buffer=b'x' * 131073))
    expect(find('#file-status')).to_contain_text('128 KB')
    page.evaluate("""() => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File(['hello'], 'sample.md', {type:'text/plain'}));
        document.querySelector('.chat-input-box').dispatchEvent(new DragEvent('drop', {dataTransfer}));
    }""")
    expect(find('#draft-files')).to_contain_text('sample.md')
    click('.remove-file')
    page.set_input_files('#chat-files', notes)
    expect(find('#draft-files .file-chip')).to_have_count(1)
    click('#btn-send-message')
    expect(find('.assistant-row strong')).to_have_count(4)
    assert 'blue,12' in Provider.last_request['messages'][-1]['content']
    select_model('gpt-5.4')
    page.evaluate("""async () => {
        const clipboardData = new DataTransfer();
        const blob = await (await fetch('/docs/workspace.png')).blob();
        clipboardData.items.add(new File([blob], 'pasted.png', {type:'image/png'}));
        document.querySelector('#chat-input-textarea').dispatchEvent(new ClipboardEvent('paste', {clipboardData}));
    }""")
    expect(find('#draft-files')).to_contain_text('pasted.png')
    click('.remove-file')
    page.set_input_files('#chat-files', [image, pdf, notes])
    expect(find('#draft-files .file-chip')).to_have_count(3)
    click('#draft-files .file-icon button')
    expect(find('#image-preview')).to_be_visible()
    page.keyboard.press('Escape')
    find('.remove-file').last.click()
    page.fill('#chat-input-textarea', 'Compare these')
    click('#btn-send-message')
    expect(find('.assistant-row strong')).to_have_count(5)
    parts = Provider.last_request['messages'][-1]['content']
    assert [p['type'] for p in parts] == ['image_url', 'file', 'text']
    assert parts[0]['image_url']['url'].startswith('data:image/png;base64,')
    assert parts[1]['file']['file_data'].startswith('data:application/pdf;base64,')
    page.reload()
    expect(find('.user-row .file-chip')).to_have_count(3)
    expect(find('.user-row .file-icon img')).to_have_attribute('alt', 'workspace.png')
    select_model('mistral')
    page.fill('#chat-input-textarea', 'Follow up')
    click('#btn-send-message')
    expect(find('#chat-input-textarea')).to_have_value('Follow up')
    select_model('gpt-5.4')
    click('#btn-send-message')
    expect(find('.assistant-row strong')).to_have_count(6)
    expect(find('#btn-send-message')).to_be_visible()
    assert Provider.last_request['messages'][-3]['content'] == parts
    click('.btn-regen-msg')
    expect(find('#btn-send-message')).to_be_visible()
    assert Provider.last_request['messages'][-3]['content'] == parts
    assert page.evaluate("""async () => {
        const {sameDestination} = await import('./js/attachments.js');
        const {getChats, getProviders} = await import('./js/storage.js');
        const msg = getChats()[0].messages.find(m => m.attachments);
        const provider = getProviders()[0];
        return sameDestination(msg, provider) &&
          !sameDestination(msg, {...provider,id:'different'}) &&
          !sameDestination(msg, {...provider,baseUrl:'https://example.invalid/'});
    }""")
    click('#theme-toggle')
    expect(find('html')).to_have_attribute('data-theme', 'dark')
    click('#nav-settings-btn')
    click('[data-section=data]')
    assert page.evaluate("""async () => {
        const storage = await import('./js/storage.js');
        const before = await storage.exportBackupJson();
        const invalid = await storage.importBackupJson('{"providers":[],"chats":[null]}');
        if (invalid.success || !(await storage.importBackupJson(before)).success) return false;
        const restored = JSON.parse(await storage.exportBackupJson());
        return restored.providers.length === 1 && restored.chats.length === 1 &&
          restored.chats[0].messages.some(m => m.attachments?.[0].data.startsWith('iVBOR'));
    }""")
    click('#btn-clear-all-data')
    with page.expect_navigation():
        click('#btn-confirm-action')
    assert await_file_count(page) == 0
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
    page.fill('.model-name-input', 'claude-sonnet-4-6')
    click('#fetch-models')
    expect(find('#model-status')).to_contain_text('404')
    expect(find('.model-name-input')).to_have_value('claude-sonnet-4-6')
    find('#discovered-models input').first.uncheck()
    click('#btn-test-connection')
    expect(find('#connection-test-result')).to_contain_text('Connection successful')
    click('#btn-save-provider')
    choose('#thinking-options [data-mode=on]')
    page.set_input_files('#chat-files', [image, pdf, notes])
    expect(find('#draft-files .file-chip')).to_have_count(3)
    page.fill('#chat-input-textarea', 'Hello')
    click('#btn-send-message')
    expect(find('.assistant-row')).to_contain_text('Claude reply')
    assert Provider.last_request['thinking'] == {'type': 'adaptive'}
    assert Provider.last_request['output_config'] == {'effort': 'medium'}
    parts = Provider.last_request['messages'][-1]['content']
    assert [p['type'] for p in parts] == ['image', 'document', 'text']
    assert parts[0]['source']['media_type'] == 'image/png'
    assert parts[1]['source']['media_type'] == 'application/pdf'
    assert 'blue,12' in parts[2]['text']
    page.reload()
    click('.thinking-panel summary')
    expect(find('.thinking-body')).to_have_text('Shared summary')
    click('#connect-provider')
    click('.btn-edit-provider')
    expect(find('#provider-api-type')).to_have_value('anthropic')
    expect(find('.model-name-input')).to_have_value('claude-sonnet-4-6')
    page.fill('#provider-base-url', 'https://example.invalid/v1')
    expect(find('#provider-api-key')).to_have_value('')
    assert not errors, errors


def await_file_count(page):
    return page.evaluate("""() => new Promise((resolve, reject) => {
        const open = indexedDB.open('localhost-ai-attachments');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const count = open.result.transaction('files').objectStore('files').count();
            count.onsuccess = () => resolve(count.result);
            open.result.close();
        };
    })""")


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        check(browser.new_page(viewport=dict(width=390, height=844)))
        browser.close()
        print('Browser smoke test passed')
