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
import { inputTypes, messageContent, removeFiles, sameDestination, storeFiles, validateFiles } from './attachments.js';


let currentAbortController = null;
let isGenerating = false;

export function getIsGenerating() {
  return isGenerating;
}

/**
 * Prepare a conversation. Activate it after the first message is stored.
 * @returns {Object} Newly created chat
 */
function createNewConversation() {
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

  return newChat;
}

/**
 * Prepare messages array for API payload, prepending Custom System Instructions if defined
 * @param {Array<Object>} chatMessages
 * @returns {Promise<Array>}
 */
async function buildApiMessages(chatMessages, provider) {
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
    if (m.content || m.attachments?.length) {
      apiMessages.push({
        role: m.role,
        content: await messageContent(m, provider)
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

export function submitUserMessage(text, callbacks = {}, files = []) {
  if ((!text.trim() && !files.length) || isGenerating) return;
  return generate(callbacks, 'send', text.trim(), null, files);
}

export function regenerateLastResponse(callbacks = {}) {
  return generate(callbacks, 'retry');
}

export function editUserMessageAndResend(id, text, callbacks = {}) {
  if (!text.trim()) return;
  return generate(callbacks, 'edit', text.trim(), id);
}

async function generate(callbacks, action, text, id, files = []) {
  if (isGenerating) return;
  const { provider, model } = getActiveProviderAndModel();
  if (!provider) return callbacks.onError?.('Connect a provider to continue.');
  let chat = getChatById(getActiveChatId());
  const timestamp = new Date().toISOString();
  if (action === 'send') {
    chat ??= createNewConversation();
    if (!chat.messages.length) chat.title = generateChatTitle(text || files[0].name);
    const user = { id: generateId(), role: 'user', content: text, timestamp };
    if (files.length) {
      user.attachments = files.map(({ id, name, type, size }) => ({ id, name, type, size }));
      user.fileProvider = provider.id;
      user.fileOrigin = new URL(provider.baseUrl).origin;
    }
    chat.messages.push(user);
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
  const types = inputTypes(provider, model);
  for (const message of chat.messages) {
    if (!message.attachments?.length) continue;
    if (!sameDestination(message, provider)) {
      return callbacks.onError?.('This chat has files for another provider. Switch back or start a new chat.');
    }
    try {
      validateFiles(message.attachments, types);
    } catch (error) {
      return callbacks.onError?.(error.message);
    }
  }
  chat.providerId = provider.id;
  chat.model = model;
  const answer = { id: generateId(), role: 'assistant', content: '', timestamp };
  isGenerating = true;
  currentAbortController = new AbortController();
  const { signal } = currentAbortController;
  try {
    // Commit the original files once. Edits and retries reuse those references.
    if (action === 'send') {
      if (files.length) await storeFiles(files);
      try {
        saveChat(chat);
      } catch (error) {
        await removeFiles(files);
        throw error;
      }
      setActiveChatId(chat.id);
      callbacks.onSent?.();
    }
    callbacks.onChatUpdated?.(chat);
    const reasoning = reasoningPreference(provider, model, getSettings().reasoningPreferences);
    callbacks.onGenerationStart?.(answer.id, reasoning?.mode === 'off');
    const result = await sendChatRequest({
      baseUrl: provider.baseUrl,
      apiType: provider.apiType,
      apiKey: provider.apiKey,
      model,
      reasoning,
      messages: await buildApiMessages(chat.messages, provider),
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
