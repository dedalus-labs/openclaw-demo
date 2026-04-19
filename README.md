# OpenClaw on Dedalus Machines

Deploy a personal AI assistant to a cloud VM with a public URL in under 60 seconds.

## What it does

1. Creates a [Dedalus Machine](https://dedaluslabs.ai) (2 vCPU, 4 GiB RAM)
2. Installs [OpenClaw](https://github.com/openclaw/openclaw) inside the VM
3. Configures the AI gateway with Claude via the Dedalus API
4. Starts the gateway and creates a public preview URL
5. Prints the URL — open it on your phone, share it with anyone

## Run

```bash
npm install
DEDALUS_API_KEY=dsk_... npx tsx demo.ts
```

Only one key needed. The Dedalus API proxies Anthropic models (`anthropic/claude-sonnet-4-20250514`).

## Cleanup

`Ctrl+C` destroys the machine.
