/**
 * Localhost AI Chat - Chat Engine & Message Controller
 * Pure Vanilla JavaScript ES Module
 */

import { generateId, generateChatTitle } from './utils.js';
import {
  getChatById,
  saveChat,
  getActiveChatId,
  setActiveChatId,
  getSettings
} from './storage.js';
import { getActiveProviderAndModel } from './providers.js';
import { sendChatRequest } from './api.js';
import { reasoningPreference } from './reasoning.js';


let currentAbortController = null;
let isGenerating = false;

export function getIsGenerating() {
  return isGenerating;
}

/**
 * Create a new conversation and switch to it
 * @returns {Object} Newly created chat
 */
export function createNewConversation() {
  const { provider, model } = getActiveProviderAndModel();
  const newChat = {
    id: generateId(),
    title: 'New Conversation',
    providerId: provider ? provider.id : '',
    model: model || '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    messages: []
  };

  saveChat(newChat);
  setActiveChatId(newChat.id);
  return newChat;
}

/**
 * Prepare messages array for API payload, prepending Custom System Instructions if defined
 * @param {Array<Object>} chatMessages
 * @returns {Array<{role: string, content: string}>}
 */
function buildApiMessages(chatMessages) {
  const settings = getSettings();
  const systemPrompt = (settings.customInstructions || '').trim();
  const apiMessages = [];

  if (systemPrompt) {
    apiMessages.push({
      role: 'system',
      content: systemPrompt
    });
  }

  for (const m of chatMessages) {
    if (m.content) {
      apiMessages.push({
        role: m.role,
        content: m.content
      });
    }
  }

  return apiMessages;
}

/**
 * Cancel active generation
 */
export function stopGeneration() {
  currentAbortController?.abort();
}

export function submitUserMessage(text, callbacks = {}) {
  if (!text.trim() || isGenerating) return;
  return generate(callbacks, 'send', text.trim());
}

export function regenerateLastResponse(callbacks = {}) {
  return generate(callbacks, 'retry');
}

export function editUserMessageAndResend(id, text, callbacks = {}) {
  if (!text.trim()) return;
  return generate(callbacks, 'edit', text.trim(), id);
}

async function generate(callbacks, action, text, id) {
  if (isGenerating) return;
  const { provider, model } = getActiveProviderAndModel();
  if (!provider) return callbacks.onError?.('Connect a provider to continue.');
  let chat = getChatById(getActiveChatId());
  const timestamp = new Date().toISOString();
  if (action === 'send') {
    chat ??= createNewConversation();
    if (!chat.messages.length) chat.title = generateChatTitle(text);
    chat.messages.push({ id: generateId(), role: 'user', content: text, timestamp });
  } else {
    if (!chat) return;
    if (action === 'edit') {
      const index = chat.messages.findIndex(m => m.role === 'user' && m.id === id);
      if (index < 0) return;
      chat.messages.length = index + 1;
      Object.assign(chat.messages[index], { content: text, timestamp });
    } else if (chat.messages.at(-1)?.role === 'assistant') {
      chat.messages.pop();
    }
    if (chat.messages.at(-1)?.role !== 'user') return;
  }
  chat.providerId = provider.id;
  chat.model = model;
  // Keep the prior messages on disk until an edit or retry succeeds.
  if (action === 'send') saveChat(chat);
  const answer = { id: generateId(), role: 'assistant', content: '', timestamp };
  isGenerating = true;
  currentAbortController = new AbortController();
  const { signal } = currentAbortController;
  try {
    callbacks.onChatUpdated?.(chat);
    const reasoning = reasoningPreference(provider, model, getSettings().reasoningPreferences);
    callbacks.onGenerationStart?.(answer.id, reasoning?.mode === 'off');
    const result = await sendChatRequest({
      baseUrl: provider.baseUrl,
      apiType: provider.apiType,
      apiKey: provider.apiKey,
      model,
      reasoning,
      messages: buildApiMessages(chat.messages),
      signal,
      onThinking(chunk) {
        if (reasoning?.mode === 'off') return;
        answer.thinking = (answer.thinking || '') + chunk;
        callbacks.onThinking?.(answer.id, chunk);
      },
      onToken(chunk, fullText) {
        answer.content = fullText;
        callbacks.onToken?.(answer.id, fullText, chunk);
      }
    });
    answer.content = result.content;
    answer.metrics = result.metrics;
    chat.messages.push(answer);
    saveChat(chat);
    callbacks.onGenerationEnd?.(answer.id, answer);
  } catch (error) {
    if (signal.aborted) {
      if (answer.content) {
        chat.messages.push(answer);
        saveChat(chat);
      }
      callbacks.onGenerationAborted?.(answer.id, answer.content);
    } else {
      callbacks.onError?.(error.message);
    }
  } finally {
    currentAbortController = null;
    isGenerating = false;
    callbacks.onStateReset?.();
  }
}
