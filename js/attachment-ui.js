import { acceptedFiles, fileHint, inputTypes, prepareFiles, readFileData } from './attachments.js';
import { getActiveProviderAndModel } from './providers.js';
import { formatBytes } from './utils.js';

function showImage(img) {
  const dialog = document.getElementById('image-preview');
  const preview = dialog.querySelector('img');
  preview.src = img.src;
  preview.alt = img.alt;
  dialog.onclose = () => preview.removeAttribute('src');
  dialog.showModal();
}

export function renderFiles(container, files, remove) {
  container.replaceChildren();
  for (const file of files) {
    const chip = document.createElement('div');
    chip.className = 'file-chip';
    const icon = document.createElement('span');
    icon.className = 'file-icon';
    const label = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = file.name;
    name.title = file.name;
    const size = document.createElement('small');
    size.textContent = formatBytes(file.size);
    label.append(name, size);
    chip.append(icon, label);
    if (file.type.startsWith('image/')) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', 'Preview ' + file.name);
      const img = new Image();
      img.alt = file.name;
      button.append(img);
      button.onclick = () => showImage(img);
      icon.append(button);
      Promise.resolve(file.data || readFileData(file)).then(data => {
        img.src = 'data:' + file.type + ';base64,' + data;
      }).catch(() => { icon.textContent = 'N/A'; });
    } else {
      icon.textContent = file.type === 'application/pdf' ? 'PDF' : 'TXT';
    }
    if (remove) {
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'remove-file';
      clear.setAttribute('aria-label', 'Remove ' + file.name);
      clear.textContent = '×';
      clear.onclick = () => remove(file);
      chip.append(clear);
    }
    container.append(chip);
  }
}

export function setupAttachments() {
  const input = document.getElementById('chat-files');
  const button = document.getElementById('attach-files');
  const status = document.getElementById('file-status');
  const list = document.getElementById('draft-files');
  const box = document.querySelector('.chat-input-box');
  const textarea = document.getElementById('chat-input-textarea');
  const send = document.getElementById('btn-send-message');
  let draft = [];
  let types = [];
  let pending = false;
  let sending = false;
  let version = 0;

  function refresh() {
    const { provider, model } = getActiveProviderAndModel();
    types = inputTypes(provider, model);
    input.accept = acceptedFiles(types);
    button.hidden = !provider;
    button.title = fileHint(types);
    button.disabled = sending || pending;
    send.disabled = pending;
    list.inert = sending || pending;
    const incompatible = draft.some(file => !types.includes(file.type));
    status.textContent = pending ? 'Preparing files…' : incompatible
      ? 'Remove unsupported attachments or switch models.' : draft.length
        ? 'Files will be sent to ' + provider.name + ' with this chat.' : '';
    status.classList.toggle('file-error', incompatible);
    renderFiles(list, draft, file => {
      draft = draft.filter(item => item !== file);
      refresh();
    });
  }

  function clear() {
    version++;
    pending = false;
    draft = [];
    refresh();
  }

  async function add(files) {
    if (!files.length || sending || pending) return;
    if (!types.length) {
      status.textContent = 'Connect a provider before attaching files.';
      return;
    }
    const current = version;
    pending = true;
    refresh();
    let error;
    try {
      const added = await prepareFiles(draft, files, types);
      if (version === current) draft.push(...added);
    } catch (err) {
      error = err.message;
    } finally {
      if (version === current) {
        pending = false;
        refresh();
        if (error) {
          status.textContent = error;
          status.classList.add('file-error');
        } else textarea.focus();
      }
    }
  }

  button.onclick = () => input.click();
  input.onchange = () => {
    const files = [...input.files];
    input.value = '';
    add(files);
  };
  textarea.addEventListener('paste', event => {
    if (!event.clipboardData.files.length) return;
    event.preventDefault();
    add([...event.clipboardData.files]);
  });
  box.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (!sending) box.classList.add('drop-active');
  });
  box.addEventListener('dragleave', event => {
    if (!box.contains(event.relatedTarget)) box.classList.remove('drop-active');
  });
  box.addEventListener('drop', event => {
    box.classList.remove('drop-active');
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    add([...event.dataTransfer.files]);
  });
  return {
    clear, refresh,
    get files() { return draft; },
    get pending() { return pending; },
    setSending(value) { sending = value; refresh(); }
  };
}
