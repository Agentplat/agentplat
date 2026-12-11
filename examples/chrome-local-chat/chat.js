import { ChromeGeminiNanoModelAdapter } from './chrome.js';

const adapter = new ChromeGeminiNanoModelAdapter();
const tenant = { tenantId: 'local-browser' };
const system = { role: 'system', content: 'Answer in clear, concise English.' };
const history = [];

const setup = document.querySelector('#setup');
const reset = document.querySelector('#reset');
const stop = document.querySelector('#stop');
const send = document.querySelector('#send');
const modelStatus = document.querySelector('#model-status');
const download = document.querySelector('#download');
const conversation = document.querySelector('#conversation');
const messages = document.querySelector('#messages');
const empty = document.querySelector('#empty');
const composer = document.querySelector('#composer');
const input = document.querySelector('#message');
const notice = document.querySelector('#notice');

let ready = false;
let generation;

async function checkAvailability() {
  setup.hidden = false;
  setup.disabled = true;
  try {
    const status = await adapter.availability();
    const labels = {
      available: 'Model downloaded.',
      downloadable: 'Chrome needs to download the model.',
      downloading: 'Chrome is downloading the model.',
      unavailable: 'Use Chrome 148 or later on a supported computer.',
    };
    modelStatus.textContent = labels[status];
    setup.hidden = status === 'unavailable';
    setup.textContent =
      status === 'available' ? 'Enable model' : 'Prepare model';
    setup.onclick = enableModel;
  } catch (error) {
    console.error(error);
    modelStatus.textContent = 'Could not check model availability.';
    setup.textContent = 'Check again';
    setup.onclick = checkAvailability;
  } finally {
    setup.disabled = false;
  }
}

async function enableModel() {
  setup.disabled = true;
  modelStatus.textContent = 'Preparing Gemini Nano…';
  notice.textContent = '';
  try {
    await adapter.prepare({
      onDownloadProgress(fraction) {
        download.hidden = false;
        download.value = fraction;
        modelStatus.textContent = `Downloading model · ${Math.round(fraction * 100)}%`;
      },
    });
    ready = true;
    setup.hidden = true;
    modelStatus.textContent = 'Ready to respond on this device.';
    reset.disabled = false;
    send.disabled = false;
    input.disabled = false;
    input.focus();
  } catch (error) {
    console.error(error);
    modelStatus.textContent = 'Could not prepare Gemini Nano.';
    setup.textContent = 'Retry';
    notice.textContent =
      'Check your connection if Chrome still needs to download the model.';
  } finally {
    download.hidden = true;
    setup.disabled = false;
  }
}

function addMessage(author, content, style) {
  const message = document.createElement('article');
  message.className = `message ${style}`;
  const label = document.createElement('h2');
  label.textContent = author;
  const body = document.createElement('p');
  const text = document.createTextNode(content);
  body.append(text);
  message.append(label, body);
  messages.append(message);
  empty.hidden = true;
  return text;
}

reset.addEventListener('click', () => {
  history.length = 0;
  messages.replaceChildren();
  empty.hidden = false;
  notice.textContent = '';
  input.value = '';
  input.focus();
});
stop.addEventListener('click', () => generation?.abort());

composer.addEventListener('submit', async (event) => {
  event.preventDefault();
  const prompt = input.value.trim();
  if (!ready || !prompt || generation) return;

  generation = new AbortController();
  const { signal } = generation;
  reset.disabled = true;
  send.disabled = true;
  stop.hidden = false;
  notice.textContent = 'Generating response…';
  input.value = '';
  const turn = { role: 'user', content: prompt };
  addMessage('You', prompt, 'user');
  const response = addMessage('Gemini Nano', '', 'assistant');
  conversation.scrollTop = conversation.scrollHeight;

  try {
    for await (const update of adapter.stream(
      { messages: [system, ...history, turn] },
      { tenant, signal },
    )) {
      if (update.type === 'text_delta') {
        const atBottom =
          conversation.scrollHeight -
            conversation.scrollTop -
            conversation.clientHeight <
          48;
        response.appendData(update.content);
        if (atBottom) conversation.scrollTop = conversation.scrollHeight;
      }
      if (update.type === 'completed') {
        history.push(turn, {
          role: 'assistant',
          content: update.result.content,
        });
        if (!response.data)
          response.data = 'The model returned an empty response.';
        notice.textContent = 'Response complete.';
      }
    }
  } catch (error) {
    if (signal.aborted) {
      response.appendData(
        response.data ? '\n\n[Response stopped]' : 'Response stopped.',
      );
      notice.textContent = 'Generation stopped.';
    } else {
      console.error(error);
      if (!response.data) response.data = 'Could not generate a response.';
      notice.textContent =
        error.name === 'QuotaExceededError'
          ? 'The message or conversation is too long. Try a shorter message or start a new conversation.'
          : 'Generation failed. You can send the message again.';
      if (!input.value) input.value = prompt;
    }
  } finally {
    generation = undefined;
    reset.disabled = false;
    send.disabled = false;
    const stopWasFocused = document.activeElement === stop;
    stop.hidden = true;
    if (stopWasFocused || document.activeElement === document.body)
      input.focus();
  }
});

void checkAvailability();
