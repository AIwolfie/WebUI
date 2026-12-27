<div align="center">

<img src="docs/masthead.svg" width="100%" alt="Localhost AI — one workspace for local and hosted models">

<br><br>

**[Quick start](#quick-start)** &nbsp; · &nbsp; **[Connect a model](#connect-a-model)** &nbsp; · &nbsp; **[Attachments](#attachments)** &nbsp; · &nbsp; **[Thinking](#thinking)** &nbsp; · &nbsp; **[Privacy](#privacy)** &nbsp; · &nbsp; **[Development](#development)**

Run the interface on your computer. Chat with a local model or bring your own API key.<br>
**Python standard library** &nbsp; · &nbsp; **Vanilla JavaScript** &nbsp; · &nbsp; **No build step**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/chat.png">
  <img src="docs/workspace.png" width="100%" alt="Localhost AI desktop workspace with searchable history, model picker and thinking controls">
</picture>

<sub>Sample conversations &nbsp; · &nbsp; <a href="docs/workspace.png">Light workspace</a> &nbsp; / &nbsp; <a href="docs/chat.png">Dark conversation</a> &nbsp; / &nbsp; <a href="docs/effort.png">Mobile controls</a></sub>

</div>

## Quick start

Install Python 3 and use a recent browser. On Windows, [download the project](https://github.com/AIwolfie/WebUI/archive/refs/heads/main.zip), extract it and double-click [**start.bat**](start.bat). Or run these commands in a terminal.

```bash
git clone https://github.com/AIwolfie/WebUI.git
cd WebUI
python server.py 8000
```

Open **[localhost:8000](http://localhost:8000)**. Use `python3` if that’s how Python is installed on your system. Press <kbd>Ctrl</kbd> + <kbd>C</kbd> in the terminal to stop the server.

> [!TIP]
> Already running Ollama? Choose **Connect provider → Ollama Local**, select an installed model and save. Leave the key blank if your local server accepts requests without one.

## Connect a model

1. Open **Settings → Providers → Add Provider**. Pick a preset or choose **OpenAI Chat Completions** or **Anthropic Messages** to match your endpoint.
2. Check the base URL before entering a key. The app automatically asks that endpoint for available models.
3. Select the chat models you want and click **Save Provider**. Switch between them using the model picker above the conversation.

If the list is empty, try **Fetch models** or type an exact model ID in the manual field. You can combine both. **Test Connection** sends a small chat request using the first configured model.

<details>
<summary><strong>Provider presets and base URLs</strong></summary>

| Provider | API format | Base URL |
| :--- | :--- | :--- |
| Ollama | OpenAI | `http://localhost:11434/v1` |
| LM Studio | OpenAI | `http://localhost:1234/v1` |
| OpenAI | OpenAI | `https://api.openai.com/v1` |
| Anthropic | Anthropic | `https://api.anthropic.com/v1` |
| DeepSeek | OpenAI | `https://api.deepseek.com/v1` |
| Groq | OpenAI | `https://api.groq.com/openai/v1` |
| OpenRouter | OpenAI | `https://openrouter.ai/api/v1` |
| TokenHarbor | OpenAI | `https://tokenharbor.ai/v1` |

For other gateways, use the URL and format supplied by your provider. Localhost AI runs the chat interface. Your chosen endpoint runs the model.

</details>

## Attachments

Click the **paperclip**, drop files onto the composer, or paste a screenshot into the message box. Click a thumbnail to enlarge it or **×** to remove a file before sending. You can send files with or without a prompt.

| Input | Supported formats | Limit per file |
| :--- | :--- | :--- |
| Images | JPEG, PNG, WebP, GIF | 5 MB |
| Documents | PDF | 8 MB |
| UTF-8 text | TXT, Markdown, CSV, JSON, logs, source code and other common text formats | 128 KB |

Attach up to **4 files totaling 8 MB per message**. Your provider may have lower limits. Text files are sent as text. Images and PDFs use the provider’s native message format.

File support is detected from model metadata or known model names. For custom endpoints, open **Settings → Providers → Edit** and set the supported formats next to the model ID. Choose only formats your provider accepts.

Follow-up requests include earlier attachments. To keep files with their original provider, the app blocks sending an attached conversation to another provider or origin. Start a new chat to switch.

## Thinking

<img align="right" src="docs/effort.png" width="208" alt="Mobile Thinking menu with On and High selected">

Choose **Thinking** next to the send button. The app remembers your preference for each provider and model across chats and reloads.

| Mode | What happens |
| :--- | :--- |
| **Auto** | The provider uses its defaults. |
| **Off** | Requests no reasoning on models that allow it. |
| **On** | Uses the selected effort for new replies, edits and retries. |

Pick **Low**, **Medium** or **High** to turn thinking on directly. Try Low for a quick rewrite and High for a complex comparison. Higher effort can take longer and use more tokens.

**While a reply streams**, expand **Thinking** above the answer to read any details the provider shares. Some models return only an answer, even with High selected. Copying an answer copies only the answer text.

<br clear="right">

<details>
<summary><strong>Why are some controls missing?</strong></summary>

The app uses advertised reasoning options when available and recognizes specific model IDs. Unknown models keep their provider defaults. Models with mandatory reasoning omit Off. A custom endpoint may handle a model differently. If it rejects a setting, choose Auto and retry.

| API | How the app sends your choice |
| :--- | :--- |
| [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat) | Uses `reasoning_effort` on recognized GPT, o-series and GPT-OSS models. Off sends `none` only on supported variants. |
| [Ollama](https://docs.ollama.com/api/openai-compatibility) | On the standard local port, recognized Qwen3 tags offer On and Off. GPT-OSS offers effort levels and requires thinking. |
| [Anthropic Messages](https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration) | Uses adaptive thinking and `output_config.effort` on supported Claude models. For older models, Low, Medium and High set budgets of 1,024, 2,048 and 4,096 tokens. |
| [OpenRouter](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens) | Reads model capabilities during discovery and uses the gateway’s `reasoning` options. Refresh and save older provider entries to pick up metadata. |
| [DeepSeek](https://api-docs.deepseek.com/guides/thinking_mode) | Recognized V4 Flash and Pro models offer Low and High. DeepSeek maps Medium to High. |

</details>

## Make it yours

| Chat | Workspace |
| :--- | :--- |
| Stop a reply and keep the partial answer. Edit a prompt or regenerate the latest response. | Search titles and messages, rename threads and collapse the sidebar. |
| Read Markdown tables and lists, or copy an entire code block with one click. | Select light, dark or system appearance. Adjust density, timestamps and automatic scrolling. |
| Set shared instructions for writing, tutoring or coding. | Inspect response metrics in developer mode and back up your data as JSON. |

<details>
<summary><strong>Keyboard shortcuts</strong></summary>

| Keys | Action |
| :--- | :--- |
| <kbd>Enter</kbd> | Send when Enter to Send is enabled |
| <kbd>Shift</kbd> + <kbd>Enter</kbd> | Insert a line break |
| <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>K</kbd> | Start a new chat |
| <kbd>Esc</kbd> | Close a menu or dialog |

</details>

## Privacy

> [!IMPORTANT]
> **API keys, chats, shared thinking details and attachments are stored without encryption** in this browser and in JSON backups. File contents live in IndexedDB. Keep backups private and import only files you trust.

- The selected provider receives your instructions, conversation context, files and credentials. In chats without attachments, switching providers sends the conversation context to the new provider on the next request. Saved thinking details stay out of follow-up requests.
- The browser contacts your endpoint directly first. If browser access fails, the included Python server can relay requests through a proxy bound to `127.0.0.1`.
- Use **Settings → Data** to export a backup before clearing browser data. A different browser, hostname or port has separate storage.

## Development

The frontend uses native ES modules. Edit [index.html](index.html), [style.css](style.css) or [js/](js/) and refresh the browser. A static HTTP server can serve the UI, but the proxy requires [server.py](server.py).

<details>
<summary><strong>Source map and browser tests</strong></summary>

| Area | Files |
| :--- | :--- |
| Navigation, composer and rendering | [app.js](js/app.js) · [ui.js](js/ui.js) · [markdown.js](js/markdown.js) |
| Model selection and reasoning | [providers.js](js/providers.js) · [reasoning.js](js/reasoning.js) |
| Requests and streaming | [chat.js](js/chat.js) · [api.js](js/api.js) |
| File input, previews and storage | [attachment-ui.js](js/attachment-ui.js) · [attachments.js](js/attachments.js) |
| Preferences and backups | [settings.js](js/settings.js) · [storage.js](js/storage.js) |

The optional [browser smoke test](smoke_test.py) uses Playwright, an isolated Chromium profile and temporary local mock providers. It needs no API key.

```bash
python -m pip install playwright
python -m playwright install chromium
python smoke_test.py
```

</details>

---

<div align="center">

**[Report an issue](https://github.com/AIwolfie/WebUI/issues)** &nbsp; · &nbsp; **[Contribute](https://github.com/AIwolfie/WebUI/pulls)** &nbsp; · &nbsp; **[MIT license](LICENSE)**

</div>
