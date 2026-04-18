import "dotenv/config";
import Dedalus from "dedalus-labs";

const client = new Dedalus({
  xAPIKey: process.env.DEDALUS_API_KEY,
  baseURL: process.env.DEDALUS_BASE_URL ?? "https://dcs.dedaluslabs.ai",
});

const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY;
if (!ANTHROPIC_KEY) throw new Error("ANTHROPIC_API_KEY is required");

const WHATSAPP = process.argv.includes("--whatsapp");

// ---------------------------------------------------------------------------
// exec helper -- run a command inside the VM, poll until done, return stdout
// ---------------------------------------------------------------------------

async function exec(
  mid: string,
  cmd: string,
  timeoutMs = 120_000
): Promise<string> {
  const e = await client.machines.executions.create({
    machine_id: mid,
    command: ["/bin/bash", "-c", cmd],
    timeout_ms: timeoutMs,
  });

  let result = e;
  while (result.status !== "succeeded" && result.status !== "failed") {
    await sleep(1000);
    result = await client.machines.executions.retrieve({
      machine_id: mid,
      execution_id: e.execution_id,
    });
  }

  const output = await client.machines.executions.output({
    machine_id: mid,
    execution_id: e.execution_id,
  });

  if (result.status === "failed") {
    const msg = output.stderr?.trim() || `exit ${result.exit_code}`;
    throw new Error(msg);
  }
  return output.stdout?.trim() ?? "";
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function log(msg: string) {
  console.log(`[${new Date().toLocaleTimeString()}] ${msg}`);
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main() {
  // 1. Create machine
  log("Creating machine (2 vCPU, 4 GiB, 10 GiB storage)...");
  const ws = await client.machines.create({
    vcpu: 2,
    memory_mib: 4096,
    storage_gib: 10,
  });
  const mid = ws.machine_id;
  log(`Machine: ${mid}`);

  // Cleanup on Ctrl+C
  process.on("SIGINT", async () => {
    log("Destroying machine...");
    await client.machines.update({ machine_id: mid, desired_state: "destroyed" });
    process.exit(0);
  });

  // Poll until running
  let machine = ws;
  while (machine.status.phase !== "running") {
    if (machine.status.phase === "failed") {
      throw new Error(`Machine failed: ${machine.status.reason}`);
    }
    await sleep(2000);
    machine = await client.machines.retrieve({ machine_id: mid });
  }
  log("Machine running.");

  // Wait for guest agent
  await sleep(5000);

  // 2. Install Node.js
  log("Installing Node.js 22...");
  await exec(
    mid,
    "curl -fsSL https://deb.nodesource.com/setup_22.x | bash - 2>&1 | tail -3 " +
      "&& apt-get install -y nodejs 2>&1 | tail -3"
  );

  // 3. Install OpenClaw
  log("Installing OpenClaw...");
  await exec(
    mid,
    "mkdir -p /home/machine/.npm-global /home/machine/.npm-cache " +
      "/home/machine/.tmp /home/machine/.openclaw /home/machine/.compile-cache && " +
      "NPM_CONFIG_PREFIX=/home/machine/.npm-global " +
      "NPM_CONFIG_CACHE=/home/machine/.npm-cache " +
      "TMPDIR=/home/machine/.tmp " +
      "npm install -g openclaw@latest 2>&1 | tail -5"
  );

  const ENV =
    "export PATH=/home/machine/.npm-global/bin:$PATH " +
    "&& export HOME=/home/machine " +
    "&& export OPENCLAW_STATE_DIR=/home/machine/.openclaw " +
    "&& export NODE_COMPILE_CACHE=/home/machine/.compile-cache " +
    "&& export OPENCLAW_NO_RESPAWN=1";

  const version = await exec(mid, `${ENV} && openclaw --version`);
  log(`OpenClaw ${version}`);

  // 4. Configure
  log("Configuring gateway...");
  await exec(mid, `${ENV} && openclaw config set gateway.mode local`);
  await exec(mid, `${ENV} && openclaw config set gateway.bind "0.0.0.0"`);
  await exec(
    mid,
    `${ENV} && openclaw config set env.vars.ANTHROPIC_API_KEY "${ANTHROPIC_KEY}"`
  );
  await exec(
    mid,
    `${ENV} && openclaw config set gateway.http.endpoints.chatCompletions.enabled true`
  );

  // 5. Start gateway
  log("Starting gateway...");
  await exec(
    mid,
    `echo '#!/bin/bash' > /home/machine/start-gateway.sh && ` +
      `echo 'export PATH=/home/machine/.npm-global/bin:$PATH' >> /home/machine/start-gateway.sh && ` +
      `echo 'export HOME=/home/machine' >> /home/machine/start-gateway.sh && ` +
      `echo 'export OPENCLAW_STATE_DIR=/home/machine/.openclaw' >> /home/machine/start-gateway.sh && ` +
      `echo 'export NODE_COMPILE_CACHE=/home/machine/.compile-cache' >> /home/machine/start-gateway.sh && ` +
      `echo 'export OPENCLAW_NO_RESPAWN=1' >> /home/machine/start-gateway.sh && ` +
      `echo 'exec openclaw gateway run --auth none > /home/machine/.openclaw/gateway.log 2>&1' >> /home/machine/start-gateway.sh && ` +
      `chmod +x /home/machine/start-gateway.sh`
  );
  await exec(
    mid,
    "setsid /home/machine/start-gateway.sh </dev/null &>/dev/null & disown && sleep 10 && echo launched"
  );

  // 6. Verify
  const health = await exec(mid, "ss -tlnp | grep 18789");
  if (!health.includes("18789")) throw new Error("Gateway not listening");
  log("Gateway healthy on :18789");

  // 7. Create preview
  log("Creating preview URL...");
  const preview = await client.machines.previews.create({
    machine_id: mid,
    port: 18789,
    protocol: "http",
  });
  log("");
  log("============================================================");
  log(`  Preview URL: ${preview.url}`);
  log("  Open this on your phone. Chat with AI in a VM.");
  log("============================================================");
  log("");

  // 8. Optional: WhatsApp
  if (WHATSAPP) {
    log("Setting up WhatsApp integration...");
    log("Scan the QR code below with WhatsApp > Linked Devices:");
    log("");

    const waExec = await client.machines.executions.create({
      machine_id: mid,
      command: ["/bin/bash", "-c", `${ENV} && openclaw integrations whatsapp`],
      timeout_ms: 60_000,
    });

    // Poll output for QR code
    let printed = false;
    for (let i = 0; i < 30; i++) {
      await sleep(2000);
      const out = await client.machines.executions.output({
        machine_id: mid,
        execution_id: waExec.execution_id,
      });
      if (out.stdout && !printed) {
        console.log(out.stdout);
        printed = true;
      }
      const status = await client.machines.executions.retrieve({
        machine_id: mid,
        execution_id: waExec.execution_id,
      });
      if (status.status === "succeeded") {
        log("WhatsApp connected! Anyone who texts you gets AI.");
        break;
      }
      if (status.status === "failed") {
        log("WhatsApp setup failed. The preview URL still works.");
        break;
      }
    }
  }

  log("Press Ctrl+C to destroy the machine and exit.");
  await new Promise(() => {}); // hang until SIGINT
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
