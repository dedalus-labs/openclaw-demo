# OpenClaw on Dedalus

Spin up a cloud VM, install an AI assistant, and share it with the world via a public URL -- all from one script.

## Setup

```bash
git clone https://github.com/dedalus-labs/openclaw-demo.git
cd openclaw-demo
cp .env.example .env   # fill in your keys
npm install
```

You need a [Dedalus API key](https://dedaluslabs.ai) and an [Anthropic API key](https://console.anthropic.com).

## Run

```bash
npx tsx demo.ts
```

## What happens

1. Creates a Dedalus machine (2 vCPU, 4 GiB RAM, 10 GiB storage)
2. Installs Node.js and [OpenClaw](https://github.com/nicepkg/openclaw) inside the VM
3. Configures the AI gateway with your Anthropic key
4. Starts the gateway (chat UI + OpenAI-compatible API)
5. Creates a public preview URL via the Dedalus tunnel
6. Prints the URL -- open it on your phone, share it with your audience

The preview URL serves OpenClaw's full Control UI: browser chat, session history, tool call visualization, streaming responses.

### WhatsApp (optional)

```bash
npx tsx demo.ts --whatsapp
```

After the preview URL is live, this connects your WhatsApp account. Scan the QR code that appears, and anyone who texts your number gets AI responses from the VM.

## Cleanup

Press `Ctrl+C` to destroy the machine.
