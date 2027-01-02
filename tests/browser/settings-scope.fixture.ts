import { test as base } from "@playwright/test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import type { Runtime } from "../../src/server/runtime.js";
import type { ProjectRegistry } from "../../src/server/project-registry.js";
import type { buildServer } from "../../src/server/app.js";

// A genuinely empty registry using production routes. The local model sentinel
// records unexpected calls; it is never an external model service.
export const test = base.extend<{ service: { url: string; root: string; endpoint: string; starts: string[]; calls: string[]; runtimes: Map<string, Runtime> } }>({
  service: async ({}, use) => {
    const [{ buildServer }, { serviceConfig }, { ServiceLogs }, { freePort }, { prepareServiceRoot, ProjectRegistry }, { ProjectRuntimeManager }, { Runtime }, { tempDir }] = await Promise.all([
      import("../../src/server/app.js"), import("../../src/server/config.js"), import("../../src/server/logs.js"), import("../../src/server/preview.js"), import("../../src/server/project-registry.js"), import("../../src/server/project-runtime.js"), import("../../src/server/runtime.js"), import("../helpers.js"),
    ]);
    const root = await tempDir(), pi = join(root, "pi");
    const starts: string[] = [], calls: string[] = [], runtimes = new Map<string, Runtime>();
    const upstream = createServer((req, res) => { calls.push(req.url ?? ""); res.writeHead(500).end(); });
    let registry: ProjectRegistry | undefined, app: Awaited<ReturnType<typeof buildServer>> | undefined;
    const logs = new ServiceLogs(join(root, "log-data"));
    try {
      await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
      const address = upstream.address();
      if (!address || typeof address === "string") throw new Error("No upstream port");
      await mkdir(pi);
      await logs.init(); logs.append(Buffer.from("scope journey process output\n"));
      const config = prepareServiceRoot(serviceConfig(await freePort(), join(root, "data"), pi));
      registry = new ProjectRegistry(config);
      const manager = new ProjectRuntimeManager(config, registry, (cfg, store) => {
        starts.push(cfg.projectId!);
        const runtime = new Runtime(cfg, store); runtimes.set(cfg.projectId!, runtime); return runtime;
      });
      app = await buildServer(config, manager, { logger: false, logs });
      const url = await app.listen({ host: config.host, port: config.port });
      await use({ url, root, endpoint: `http://127.0.0.1:${address.port}`, starts, calls, runtimes });
    } finally {
      await app?.close(); registry?.close(); await logs.close();
      if (upstream.listening) await new Promise<void>(resolve => { upstream.close(() => resolve()); upstream.closeAllConnections(); });
      await rm(root, { recursive: true, force: true });
    }
  },
  baseURL: async ({ service }, use) => use(service.url),
});

export async function repo(root: string, name: string) {
  const { exec } = await import("../helpers.js");
  const path = join(root, name);
  await mkdir(join(path, "openspec"), { recursive: true });
  await writeFile(join(path, "openspec", "config.yaml"), "schema: spec-driven\n");
  await exec("git", ["init", "--initial-branch=main"], { cwd: path });
  await exec("git", ["add", "."], { cwd: path });
  await exec("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", "-c", "commit.gpgsign=false", "commit", "-m", "fixture"], { cwd: path });
  return path;
}
