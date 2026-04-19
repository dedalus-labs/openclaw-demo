import Dedalus from "dedalus";

const API_KEY = process.env.DEDALUS_API_KEY;
if (!API_KEY) throw new Error("Set DEDALUS_API_KEY");

const client = new Dedalus({
  xAPIKey: API_KEY,
  baseURL: process.env.DEDALUS_BASE_URL ?? "https://dcs.dedaluslabs.ai",
});

const H = "/home/machine";
const BIN = `${H}/node-v22.15.0-linux-x64/bin`;
const ENV = `export HOME=${H} PATH=${H}/.npm-global/bin:${BIN}:$PATH OPENCLAW_STATE_DIR=${H}/.openclaw OPENCLAW_NO_RESPAWN=1 NPM_CONFIG_PREFIX=${H}/.npm-global NPM_CONFIG_CACHE=${H}/.npm-cache TMPDIR=${H}/.tmp`;

function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }
function log(msg: string) { console.log(`[${new Date().toLocaleTimeString()}] ${msg}`); }

async function exec(mid: string, cmd: string, timeoutMs = 120_000): Promise<string> {
  const e = await client.machines.executions.create({ machine_id: mid, command: ["/bin/bash", "-c", cmd], timeout_ms: timeoutMs });
  let r = e;
  while (r.status !== "succeeded" && r.status !== "failed") { await sleep(1000); r = await client.machines.executions.retrieve({ machine_id: mid, execution_id: e.execution_id }); }
  const out = await client.machines.executions.output({ machine_id: mid, execution_id: e.execution_id });
  if (r.status === "failed") throw new Error(out.stderr?.trim() || `exit ${r.exit_code}`);
  return out.stdout?.trim() ?? "";
}

async function getOrCreateMachine(): Promise<string> {
  const list = await client.machines.list({ limit: 10 });
  const hit = list.items?.find((m: any) => m.status.phase === "running");
  if (hit) { log(`Reusing ${hit.machine_id}`); return hit.machine_id; }
  log("Creating machine...");
  const ws = await client.machines.create({ vcpu: 2, memory_mib: 4096, storage_gib: 10 });
  log(`Machine ${ws.machine_id}`);
  while ((await client.machines.retrieve({ machine_id: ws.machine_id })).status.phase !== "running") await sleep(1000);
  log("Running."); await sleep(2000);
  return ws.machine_id;
}

async function has(mid: string, check: string): Promise<boolean> {
  return (await exec(mid, `${check} 2>/dev/null && echo ok || echo no`)).includes("ok");
}

async function main() {
  const mid = await getOrCreateMachine();
  process.on("SIGINT", async () => { log("Destroying..."); await client.machines.update({ machine_id: mid, desired_state: "destroyed" }); process.exit(0); });

  // Node.js (tarball, no apt/unzip needed)
  if (!await has(mid, `test -x ${BIN}/node`)) {
    log("Installing Node.js...");
    await exec(mid, `curl -fsSL https://nodejs.org/dist/v22.15.0/node-v22.15.0-linux-x64.tar.xz | tar -xJ -C ${H}`);
  } else log("Node.js ready.");

  // OpenClaw (npm global to /home/machine)
  if (!await has(mid, `${ENV} && command -v openclaw`)) {
    log("Installing OpenClaw...");
    await exec(mid, `mkdir -p ${H}/.npm-global ${H}/.npm-cache ${H}/.tmp ${H}/.openclaw && ${ENV} && npm i -g openclaw@latest 2>&1 | tail -3`);
  } else log("OpenClaw ready.");

  log(`OpenClaw ${await exec(mid, `${ENV} && openclaw --version`)}`);

  // Configure (idempotent, fast)
  log("Configuring...");
  await exec(mid, `${ENV} && ` + [
    `openclaw config set gateway.mode local`,
    `openclaw config set gateway.bind "0.0.0.0"`,
    `openclaw config set agent.model "anthropic/claude-sonnet-4-20250514"`,
    `openclaw config set env.vars.ANTHROPIC_API_KEY "${API_KEY}"`,
    `openclaw config set env.vars.ANTHROPIC_BASE_URL "https://api.dedaluslabs.ai/v1"`,
    `openclaw config set gateway.http.endpoints.chatCompletions.enabled true`,
  ].join(" && "));

  // Gateway
  if (await has(mid, "ss -tlnp | grep 18789")) {
    log("Gateway already running.");
  } else {
    log("Starting gateway...");
    await exec(mid, `cat > ${H}/run-gw.sh << 'EOF'\n#!/bin/bash\nexport HOME=${H}\nexport PATH=${H}/.npm-global/bin:${BIN}:$PATH\nexport OPENCLAW_STATE_DIR=${H}/.openclaw\nexport OPENCLAW_NO_RESPAWN=1\nexec openclaw gateway run --auth none >> ${H}/.openclaw/gateway.log 2>&1\nEOF\nchmod +x ${H}/run-gw.sh`);
    await exec(mid, `setsid ${H}/run-gw.sh </dev/null &>/dev/null & disown && sleep 10`);
    if (!await has(mid, "ss -tlnp | grep 18789")) throw new Error("Gateway failed to start");
  }
  log("Gateway healthy.");

  // Preview
  log("Creating preview...");
  const p = await client.machines.previews.create({ machine_id: mid, port: 18789, protocol: "http" });
  log("\n============================================================");
  log(`  ${p.url}`);
  log("  Open on your phone. Chat with AI running in a VM.");
  log("============================================================\n");
  log("Ctrl+C to destroy.");
  await new Promise(() => {});
}

main().catch((err) => { console.error(err); process.exit(1); });
