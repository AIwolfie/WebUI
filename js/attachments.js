import { generateId } from './utils.js';

const images = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const pdf = 'application/pdf';
const text = 'text/plain';
const extensions = 'txt md markdown csv tsv json jsonl yaml yml xml html css js jsx ts tsx py java c cpp h cs go rs rb php sh sql log toml ini'.split(' ');
const MB = 1024 * 1024;

export function inputTypes(provider, model) {
  const types = [text];
  if (!provider) return [];
  const override = provider.fileModes?.[model];
  const reported = provider.inputModalities?.[model];
  const id = model.toLowerCase().split('/').pop();
  const vision = /^(gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-4-vision|gpt-5|gpt-6|o1(?!-mini|-preview)|o3(?!-mini)|o4-mini|claude-(3|sonnet|opus|haiku)|gemini-[123])([.:-]|$)/.test(id)
    && !/audio|transcribe|tts|realtime|image-|search-preview/.test(id);
  const localVision = /^(llava|bakllava|moondream|gemma3(?!:1b)|llama3\.2-vision|qwen(2\.5|3)-vl|minicpm-v)([-.:]|$)/.test(id);
  const imageOK = Array.isArray(reported) ? reported.includes('image') : vision || localVision;
  const pdfOK = Array.isArray(reported) ? reported.includes('file') || reported.includes('pdf') : vision;
  if (override === 'text') return types;
  if (override === 'image' || override === 'all' || imageOK) types.push(...images);
  if (override === 'all' || (!override && pdfOK)) types.push(pdf);
  return types;
}

export function acceptedFiles(types) {
  return [...types.filter(type => type !== text), ...extensions.map(ext => '.' + ext)].join(',');
}

export function fileHint(types) {
  const formats = [types.includes(images[0]) && 'images', types.includes(pdf) && 'PDFs', 'text files'];
  return 'Attach ' + formats.filter(Boolean).join(', ') + ' (up to 4 files, 8 MB total)';
}

function fileType(file) {
  const ext = file.name.toLowerCase().split('.').pop();
  if (extensions.includes(ext)) return text;
  if (ext === 'pdf') return pdf;
  const image = ext === 'jpg' ? 'image/jpeg' : 'image/' + ext;
  if (images.includes(image)) return image;
  return file.type;
}

export function validateFiles(files, types = [text, pdf, ...images]) {
  if (!Array.isArray(files) || files.length > 4) throw new Error('Attach up to 4 files per message.');
  let total = 0;
  for (const file of files) {
    if (!file || typeof file.name !== 'string' || !file.name || !Number.isInteger(file.size) || file.size < 1) {
      throw new Error('Choose a non-empty file.');
    }
    if (!types.includes(file.type)) {
      throw new Error(file.name + ' is not supported here. ' + fileHint(types) + ' or switch models.');
    }
    if (file.type === text && file.size > 128 * 1024) throw new Error('Text files must be 128 KB or smaller.');
    if (images.includes(file.type) && file.size > 5 * MB) throw new Error('Images must be 5 MB or smaller.');
    total += file.size;
  }
  if (total > 8 * MB) throw new Error('Attachments must total 8 MB or less per message.');
}

function decodeText(bytes) {
  try {
    const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!content.includes('\0')) return content;
  } catch { /* Reject binary input. */ }
  throw new Error('Use a UTF-8 text file.');
}

function textContent(data) {
  return decodeText(Uint8Array.from(atob(data), c => c.charCodeAt(0)));
}

export async function prepareFiles(existing, files, types) {
  const added = files.map(file => ({
    id: generateId(), name: file.name, type: fileType(file), size: file.size
  }));
  validateFiles([...existing, ...added], types);
  return Promise.all(added.map(async (item, index) => {
    const file = files[index];
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = () => reject(new Error('Could not read ' + item.name));
      reader.readAsDataURL(file);
    });
    await validateData(item, data);
    return { ...item, data };
  }));
}

export async function validateData(file, data) {
  if (typeof data !== 'string' || data.length !== 4 * Math.ceil(file.size / 3) || atob(data).length !== file.size) {
    throw new Error('Invalid attachment data.');
  }
  if (file.type === text) {
    textContent(data);
  } else if (file.type === pdf) {
    if (!atob(data.slice(0, 8)).startsWith('%PDF-')) throw new Error('Invalid PDF file.');
  } else {
    const signature = atob(data.slice(0, 16));
    const expected = { 'image/jpeg': '\xff\xd8\xff', 'image/png': '\x89PNG', 'image/gif': 'GIF8', 'image/webp': 'RIFF' };
    if (!signature.startsWith(expected[file.type])) throw new Error('Image contents do not match the file type.');
    const img = new Image();
    img.src = 'data:' + file.type + ';base64,' + data;
    try { await img.decode(); } catch { throw new Error('Cannot read ' + file.name); }
  }
}

// Keep binary data out of the synchronous chat index and out of message text.
let connection;
function database() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const open = indexedDB.open('localhost-ai-attachments', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('files');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
  }
  return connection;
}

async function transaction(mode, operation) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', mode);
    tx.onabort = () => reject(tx.error || new Error('Attachment storage unavailable.'));
    const request = operation(tx.objectStore('files'));
    tx.oncomplete = () => resolve(request?.result);
  });
}

export function storeFiles(files) {
  if (!files.length) return;
  return transaction('readwrite', store => {
    for (const {id, data} of files) store.add(data, id);
  });
}

export function removeFiles(files) {
  if (!files.length) return;
  return transaction('readwrite', store => {
    for (const file of files) store.delete(file.id);
  });
}

export function clearFiles() {
  return transaction('readwrite', store => store.clear());
}

export function allFiles(chats) {
  return chats.flatMap(chat => chat.messages.flatMap(message => message.attachments || []));
}

export async function readFileData(file) {
  const data = await transaction('readonly', store => store.get(file.id));
  if (!data) throw new Error('Missing file: ' + file.name + '. Reattach it in a new chat.');
  return data;
}

export function sameDestination(message, provider) {
  return message.fileProvider === provider.id && message.fileOrigin === new URL(provider.baseUrl).origin;
}

export async function messageContent(message, provider) {
  if (!message.attachments?.length) return message.content;
  const parts = [];
  const snippets = [];
  for (const file of message.attachments) {
    const data = await readFileData(file);
    if (file.type === text) {
      snippets.push('Attached file ' + JSON.stringify(file.name) + '\n' + textContent(data));
      continue;
    }
    const isPDF = file.type === pdf;
    if (provider.apiType === 'anthropic') {
      parts.push({ type: isPDF ? 'document' : 'image',
        source: { type: 'base64', media_type: file.type, data } });
    } else {
      const url = 'data:' + file.type + ';base64,' + data;
      parts.push(isPDF ? { type: 'file', file: { filename: file.name, file_data: url } }
        : { type: 'image_url', image_url: { url } });
    }
  }
  const prompt = [...snippets, message.content].filter(Boolean).join('\n\n');
  if (!parts.length) return prompt;
  if (prompt) parts.push({ type: 'text', text: prompt });
  return parts;
}
