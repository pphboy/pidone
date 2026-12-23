#!/usr/bin/env node
import { Command } from "commander";
import { serviceConfig } from "./config.js";
import { acquireServiceOwnership, prepareServiceRoot, ProjectRegistry } from "./project-registry.js";
import { ProjectRuntimeManager } from "./project-runtime.js";
import { buildServer } from "./app.js";
import { ServiceLogs } from "./logs.js";
import { initializeAgentProcessEnvironment } from "./agent-environment.js";
import { errorText } from "./store.js";
import { checkSystemGit } from "./git-executor.js";

const hostPath = initializeAgentProcessEnvironment();
const program = new Command().name("pidone").description("PiDone local task workbench");
program.command("serve", { isDefault: true })
  .option("--port <port>", "本机监听端口", "14310")
  .action(async (options: { port: string }) => {
    const port = Number(options.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw new Error("端口必须在 1024 到 65535 之间");
    try { await checkSystemGit(hostPath); }
    catch (error) {
      console.error("PiDone:", errorText(error));
      process.exitCode = 1;
      return;
    }
    const config = prepareServiceRoot(serviceConfig(port));
    const release = acquireServiceOwnership(config);
    let registry: ProjectRegistry | undefined;
    const logs = new ServiceLogs(config.root);
    let app: Awaited<ReturnType<typeof buildServer>> | undefined;
    let cleaned = false;
    const cleanup = async () => {
      if (cleaned) return;
      cleaned = true;
      try { registry?.close(); await logs.close(); }
      finally { release(); }
    };
    try {
      registry = new ProjectRegistry(config);
      const projects = new ProjectRuntimeManager(config, registry);
      try { await logs.init(); logs.install(); }
      catch { console.error("PiDone: log capture unavailable"); }
      app = await buildServer(config, projects, { logs, onClose: cleanup });
      for (const signal of ["SIGINT", "SIGTERM"] as const)
        process.once(signal, () => {
          void app!.close().then(() => process.exit(0), error => {
            console.error(errorText(error));
            process.exit(1);
          });
        });
      await app.listen({ host: config.host, port: config.port });
      console.log(`PiDone: http://127.0.0.1:${port}`);
    } catch (error) {
      if (app) await app.close().catch(() => {});
      await cleanup();
      throw error;
    }
  });
await program.parseAsync();
