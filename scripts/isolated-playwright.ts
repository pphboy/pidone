import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { freePort } from "../src/server/preview.js";

function requested(name: string) {
  const value = process.env[name];
  if (!value || value === "0") return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid " + name);
  return port;
}

const args = process.argv.slice(2);
const http = requested("PIDONE_E2E_PORT"), tls = requested("PIDONE_E2E_HTTPS_PORT");
const https = !!tls || args.includes("--https");
const run = resolve("test-results", randomUUID());
await mkdir(run, { recursive: true });
for (let attempt = 1; ; attempt++) {
  const id = randomUUID();
  const output = join(run, String(attempt));
  await mkdir(output);
  const port = http ?? await freePort();
  const secure = https ? tls ?? await freePort() : 0;
  if (port === secure) {
    if ((http && tls) || attempt >= 3) throw Error("HTTP and HTTPS require separate ports");
    continue;
  }
  console.log(JSON.stringify({ port, httpsPort: secure, output }));
  const child = spawn(process.execPath, [
    fileURLToPath(import.meta.resolve("@playwright/test/cli")), "test", ...args.filter(a => a !== "--https"),
  ], {
    stdio: "inherit",
    env: { ...process.env, PIDONE_E2E_RUN: id, PIDONE_E2E_OUTPUT: output,
      PIDONE_E2E_PORT: String(port), PIDONE_E2E_HTTPS_PORT: String(secure), PLAYWRIGHT_HTML_OUTPUT_DIR: join(output, "report") },
  });
  const [code] = await once(child, "exit");
  const conflict = join(output, "conflict");
  if (code === 0 || !existsSync(conflict) || attempt >= 3) {
    process.exitCode = code ?? 1;
    break;
  }
  const failedPort = Number(await readFile(conflict, "utf8"));
  if (http === failedPort || tls === failedPort) {
    process.exitCode = 1;
    break;
  }
}
