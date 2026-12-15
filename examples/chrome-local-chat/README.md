# On-device Gemini Nano chat

An English-language chat that streams text through AgentPlat's
`ChromeGeminiNanoModelAdapter`. The static site uses Chrome's on-device Prompt
API. It needs no inference server, provider credentials, or pay-per-token API.

## Run locally

Install Node.js 24 with Corepack, Python 3, and Chrome 148 or later on a
[supported computer](https://developer.chrome.com/docs/ai/get-started). From
a checkout of AgentPlat:

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @agentplat/model-gemini... build
node examples/chrome-local-chat/build.mjs
python3 -m http.server 8080 --bind 127.0.0.1 --directory examples/chrome-local-chat/dist
```

1. Open [http://localhost:8080](http://localhost:8080) in Chrome.
2. Click **Prepare model** to let Chrome download Gemini Nano if needed, or
   **Enable model** if it is already downloaded.
3. Send “My name is Sam. Suggest three things to do in a city park.” Then send
   “What is my name?” Watch the text stream in, and try **Stop** and
   **New conversation**.

Once the model is downloaded and the page is loaded, generation can run
without an internet connection. The example retains completed turns in memory
and passes them as AgentPlat `ModelRequest.messages`. Reloading the page or
starting a new conversation clears that history. If Chrome's context window
fills, start a new conversation or shorten the input. Stop the static server
with Ctrl+C.

## Use the adapter in your application

The example builds the adapter from this checkout and copies the compiled
module declared by `@agentplat/model-gemini/chrome` into the static site. To use
the published adapter in your own bundled browser project, install the package:

```sh
npm install --save-exact @agentplat/model-gemini@1.12.0
```

Import `ChromeGeminiNanoModelAdapter` from `@agentplat/model-gemini/chrome`.
