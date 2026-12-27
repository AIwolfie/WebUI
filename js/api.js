import { applyReasoning } from './reasoning.js';

// OpenAI-compatible Chat Completions and Anthropic-compatible Messages.
function endpointFor(baseUrl, resource) {
  const url = new URL(baseUrl.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Enter a valid HTTP or HTTPS base URL.');
  }
  url.hash = '';
  const path = url.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|messages|models)$/, '');
  // Preserve existing gateway prefixes and fully qualified chat endpoints.
  const explicit = /\/(chat\/completions|messages|models)\/?$/.test(url.pathname);
  const prefix = explicit || /\/v\d+(?:\/|$)/.test(path) ? path : path + '/v1';
  url.pathname = prefix + '/' + resource;
  return url.href;
}

export function buildChatCompletionsUrl(baseUrl, apiType) {
  return endpointFor(baseUrl, apiType === 'anthropic' ? 'messages' : 'chat/completions');
}

export function getAuthHeaders(apiKey, apiType) {
  const headers = { 'Content-Type': 'application/json' };
  const key = apiKey?.trim();
  if (apiType === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    if (key) headers['x-api-key'] = key;
  } else if (key) {
    headers.Authorization = 'Bearer ' + key;
  }
  return headers;
}

export async function fetchModels({ baseUrl, apiKey, apiType, signal }) {
  const url = new URL(endpointFor(baseUrl, 'models'));
  const headers = getAuthHeaders(apiKey, apiType);
  delete headers['Content-Type'];
  const models = new Set();
  const modelReasoning = new Map();
  const inputModalities = new Map();
  const cursors = new Set();
  while (true) {
    const response = await fetchWithProxyFallback(url.href, { method: 'GET', headers, signal });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const page = await response.json();
    const items = Array.isArray(page) ? page : page.data ?? page.models;
    if (!Array.isArray(items)) throw new Error('Invalid model list');
    for (const item of items) {
      const id = typeof item === 'string' ? item : item?.id ?? item?.name;
      if (typeof id !== 'string' || !id.trim()) continue;
      models.add(id.trim());
      const inputs = item.architecture?.input_modalities ?? item.input_modalities;
      if (Array.isArray(inputs)) {
        inputModalities.set(id.trim(), inputs.filter(input => ['text', 'image', 'file', 'pdf'].includes(input)));
      }
      if (item.reasoning && typeof item.reasoning === 'object') {
        const { supported_efforts, mandatory, default_effort } = item.reasoning;
        modelReasoning.set(id.trim(), { supported_efforts, mandatory, default_effort });
      }
    }
    if (!page.has_more || !page.last_id || cursors.has(page.last_id)) break;
    cursors.add(page.last_id);
    url.searchParams.set('after_id', page.last_id);
  }
  return { ids: [...models], modelReasoning, inputModalities };
}

/**
 * Check if an error looks like a browser CORS or network block
 * @param {Error} error
 * @returns {boolean}
 */
export function isCorsOrNetworkError(error) {
  if (!error) return false;
  const msg = error.message ? error.message.toLowerCase() : '';
  return (
    error.name === 'TypeError' &&
    (msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('cross-origin') ||
      msg.includes('load failed'))
  );
}

/**
 * Helper to execute a fetch request with automatic local proxy fallback on CORS error
 * @param {string} endpoint
 * @param {Object} options
 * @returns {Promise<Response>}
 */
async function fetchWithProxyFallback(endpoint, options) {
  try {
    // 1. First attempt direct browser-to-API request
    const response = await fetch(endpoint, { ...options, redirect: 'error' });
    return response;
  } catch (err) {
    if (options.signal?.aborted) {
      throw err;
    }

    // 2. If blocked by CORS / Network, attempt routing through local server proxy
    if (isCorsOrNetworkError(err)) {
      console.warn(`[API] Direct connection blocked by CORS. Retrying via local proxy for: ${endpoint}`);
      try {
        const proxyHeaders = {
          ...options.headers,
          'x-target-url': endpoint
        };

        const proxyResponse = await fetch('/api/proxy', {
          method: options.method,
          headers: proxyHeaders,
          body: options.body,
          signal: options.signal
        });

        return proxyResponse;
      } catch (proxyErr) {
        if (options.signal?.aborted) {
          throw proxyErr;
        }
        throw new Error(
          'Unable to connect from the browser (CORS blocked) and local proxy is not reachable. Ensure start.bat or server.py is running.'
        );
      }
    }

    throw err;
  }
}

// Only display text the endpoint explicitly returns. Ignore signatures and
// redacted or encrypted blocks.
function reasoningText(part) {
  if (!part) return '';
  const text = part.reasoning_content || part.reasoning || part.thinking;
  if (typeof text === 'string') return text;
  if (!Array.isArray(part.reasoning_details)) return '';
  return part.reasoning_details.map(block => {
    if (block.type === 'reasoning.summary') return block.summary;
    if (block.type === 'reasoning.text') return block.text;
    return '';
  }).join('');
}

// Some local servers put a leading <think> block in the answer stream.
// Hold partial delimiters across chunks without delaying normal answers.
function splitThinking(onThinking, onAnswer) {
  let state = 'start';
  let pending = '';
  return (chunk, done = false) => {
    pending += chunk;
    if (state === 'start') {
      const start = pending.trimStart();
      if (start.startsWith('<think>')) {
        state = 'thinking';
        pending = start.slice(7);
      } else if (!done && '<think>'.startsWith(start)) {
        return;
      } else state = 'answer';
    }
    if (state === 'thinking') {
      const end = pending.indexOf('</think>');
      if (end < 0) {
        let keep = 0;
        if (!done) {
          const tail = pending.lastIndexOf('<');
          if (tail >= 0 && '</think>'.startsWith(pending.slice(tail))) keep = pending.length - tail;
        }
        const count = pending.length - keep;
        if (count) onThinking(pending.slice(0, count));
        pending = pending.slice(count);
        return;
      }
      if (end) onThinking(pending.slice(0, end));
      pending = pending.slice(end + 8);
      state = 'answer';
    }
    if (pending) onAnswer(pending);
    pending = '';
  };
}

/**
 * Send chat request with streaming or non-streaming support
 * @param {Object} options
 * @param {string} options.baseUrl
 * @param {string} options.apiKey
 * @param {string} options.model
 * @param {Array<{role: string, content: string}>} options.messages
 * @param {boolean} [options.stream=true]
 * @param {AbortSignal} [options.signal]
 * @param {Function} [options.onToken] - Called as tokens arrive: (chunkText, fullText)
 * @param {Function} [options.onThinking] - Provider-supplied reasoning text chunks
 * @returns {Promise<{content: string, metrics: Object}>}
 */
export async function sendChatRequest({
  baseUrl,
  apiType,
  apiKey,
  model,
  messages,
  reasoning,
  stream = true,
  signal,
  onToken,
  onThinking
}) {
  const endpoint = buildChatCompletionsUrl(baseUrl, apiType);
  const headers = getAuthHeaders(apiKey, apiType);

  const payload = {
    model: model || 'default',
    messages: messages.map(m => ({
      role: m.role,
      content: m.content
    })),
    stream: Boolean(stream)
  };

  if (apiType === 'anthropic') {
    payload.max_tokens = 4096;
    const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
    if (system) payload.system = system;
    payload.messages = payload.messages.filter(m => m.role !== 'system');
  }

  applyReasoning(payload, reasoning);
  const startTime = performance.now();
  let response;

  try {
    response = await fetchWithProxyFallback(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal
    });
  } catch (err) {
    if (signal?.aborted) {
      throw new Error('Generation stopped by user.');
    }
    throw err;
  }

  // If streaming was requested but API returned 400 indicating stream unsupported, fallback
  if (!response.ok && stream && response.status === 400) {
    let errorJson = null;
    try {
      errorJson = await response.clone().json();
    } catch {
      // ignore
    }
    const errText = JSON.stringify(errorJson || '').toLowerCase();
    if (errText.includes('stream')) {
      console.warn('[API] Streaming unsupported by endpoint, retrying without stream.');
      return sendChatRequest({
        baseUrl,
        apiType,
        apiKey,
        model,
        messages,
        reasoning,
        stream: false,
        signal,
        onToken,
        onThinking
      });
    }
  }

  // Handle HTTP errors
  if (!response.ok) {
    let errorMessage = `HTTP ${response.status} ${response.statusText}`;
    try {
      const errData = await response.json();
      if (errData?.error?.message) {
        errorMessage = errData.error.message;
      } else if (typeof errData?.error === 'string') {
        errorMessage = errData.error;
      } else if (errData?.message) {
        errorMessage = errData.message;
      }
    } catch {
      // ignore
    }

    if (response.status === 401) {
      throw new Error(`401 Unauthorized: ${errorMessage}. Check your API key in Settings.`);
    } else if (response.status === 403) {
      throw new Error(`403 Forbidden: Access denied. ${errorMessage}`);
    } else if (response.status === 404) {
      throw new Error(`404 Not Found: Endpoint does not exist at ${endpoint}`);
    } else if (response.status === 429) {
      throw new Error(`429 Rate limit reached or quota exhausted: ${errorMessage}`);
    } else if (response.status >= 500) {
      throw new Error(`Server Error (${response.status}): ${errorMessage}`);
    } else {
      throw new Error(`Request failed (${response.status}): ${errorMessage}`);
    }
  }

  let accumulatedText = '';
  const emitThinking = chunk => { if (chunk) onThinking?.(chunk); };
  const receive = splitThinking(emitThinking, token => {
    accumulatedText += token;
    onToken?.(token, accumulatedText);
  });

  // Process Streaming Response
  if (stream && response.body && !response.headers.get('content-type')?.includes('json')) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let bytesReceived = 0;

    try {
      readStream: while (true) {
        const { done, value } = await reader.read();
        bytesReceived += value?.byteLength || 0;
        buffer += done ? decoder.decode() + '\n' : decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          if (!line.trimStart().startsWith('data:')) continue;
          const data = line.trimStart().slice(5).trim();
          if (data === '[DONE]') {
            await reader.cancel();
            break readStream;
          }
          if (!data) continue;
          const parsed = JSON.parse(data);
          if (parsed.error) throw new Error(parsed.error.message || String(parsed.error));
          const choice = parsed.choices?.[0];
          if (parsed.type === 'message_stop') {
            await reader.cancel();
            break readStream;
          }
          const part = apiType === 'anthropic'
            ? parsed.delta || parsed.content_block
            : choice?.delta || choice?.message;
          emitThinking(reasoningText(part));
          const token = apiType === 'anthropic'
            ? parsed.delta?.text || parsed.content_block?.text
            : choice?.delta?.content || choice?.message?.content || choice?.text;
          if (typeof token === 'string') receive(token);
        }
        if (done) break;
      }
      receive('', true);
      if (!accumulatedText.trim()) throw new Error('No answer returned. Check your provider and model.');
    } catch (streamErr) {
      if (signal?.aborted) {
        throw new Error('Generation stopped by user.');
      }
      throw streamErr;
    }

    const durationMs = Math.round(performance.now() - startTime);

    return {
      content: accumulatedText,
      metrics: {
        status: response.status,
        durationMs,
        responseSize: bytesReceived,
        streaming: true,
        model: model || 'default'
      }
    };
  }

  // Process Non-Streaming Response
  const data = await response.json();
  const durationMs = Math.round(performance.now() - startTime);
  const content =
    data.choices?.[0]?.message?.content ||
    data.choices?.[0]?.text ||
    (Array.isArray(data.content)
      ? data.content.filter(block => block.type === 'text').map(block => block.text).join('')
      : data.content) ||
    '';

  emitThinking(reasoningText(data.choices?.[0]?.message));
  if (Array.isArray(data.content)) {
    for (const block of data.content) emitThinking(reasoningText(block));
  }
  receive(content, true);
  if (!accumulatedText.trim()) throw new Error(data.error?.message || 'No answer returned. Check your provider and model.');
  return {
    content: accumulatedText,
    metrics: {
      status: response.status,
      durationMs,
      responseSize: JSON.stringify(data).length,
      streaming: false,
      model: data.model || model || 'default'
    }
  };
}

/**
 * Test Connection to an API provider with automatic proxy fallback
 * @param {Object} options
 * @param {string} options.baseUrl
 * @param {string} options.apiKey
 * @param {string} [options.model]
 * @returns {Promise<{ok: boolean, status: number, message: string}>}
 */
export async function testConnection({ baseUrl, apiType, apiKey, model }) {
  if (!baseUrl) {
    return {
      ok: false,
      status: 0,
      message: 'Base URL is required.'
    };
  }

  const endpoint = buildChatCompletionsUrl(baseUrl, apiType);
  const headers = getAuthHeaders(apiKey, apiType);

  if (!model) return { ok: false, status: 0, message: 'Select or enter a model to test.' };
  const testPayload = {
    model,
    messages: [
      {
        role: 'user',
        content: 'ping'
      }
    ],
    max_tokens: 5
  };

  try {
    const res = await fetchWithProxyFallback(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(testPayload)
    });

    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        message: 'Provider responded successfully.'
      };
    }

    let detail = '';
    try {
      const errJson = await res.json();
      detail = errJson?.error?.message || errJson?.error || errJson?.message || '';
    } catch {
      // ignore
    }

    let friendlyMsg = `Status ${res.status}: ${res.statusText}`;
    if (res.status === 401) friendlyMsg = '401 Unauthorized: Invalid or missing API key.';
    if (res.status === 403) friendlyMsg = '403 Forbidden: Access denied by provider.';
    if (res.status === 404) friendlyMsg = `404 Not Found: Endpoint does not exist at ${endpoint}`;
    if (res.status === 429) friendlyMsg = '429 Rate Limit Exceeded or quota exhausted.';

    if (detail) {
      friendlyMsg += ` (${detail})`;
    }

    return {
      ok: false,
      status: res.status,
      message: friendlyMsg
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      message: `Connection failed: ${err.message}`
    };
  }
}
