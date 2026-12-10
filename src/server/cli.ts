import { Command } from "commander";
import { join } from "node:path";
import { serverConfig, loadSettings } from "./config.js";
import { Store } from "./store.js";
import { buildServer } from "./app.js";
import { Runtime } from "./runtime.js";
import { registerRuntimeRoutes } from "./routes.js";
import { ServiceLogs } from "./logs.js";
import { initializeAgentProcessEnvironment } from "./agent-environment.js";

initializeAgentProcessEnvironment();
const program = new Command()
  .name("pidone")
  .description("PiDone local task workbench");
program
  .command("serve", { isDefault: true })
  .option("--project <path>", "项目 Git 仓库根目录", process.cwd())
  .option("--data-dir <path>", "运行数据目录", ".pidone")
  .option("--port <port>", "本机监听端口", "4310")
  .action(
    async (options: { project: string; dataDir: string; port: string }) => {
      const port = Number(options.port);
      if (!Number.isInteger(port) || port < 1024 || port > 65535)
        throw new Error("端口必须在 1024 到 65535 之间");
      const config = serverConfig(options.project, options.dataDir, port);
      const logs = new ServiceLogs(config.dataDir);
      try { await logs.init(); logs.install(); }
      catch { console.error("PiDone: log capture unavailable"); }
      await loadSettings(config);
      const store = new Store(join(config.dataDir, "pidone.sqlite"));
      const runtime = new Runtime(config, store);
      // Settle leftover timing before any client can read or advance it.
      store.markInterrupted();
      const app = await buildServer(config, store, {
        logs,
        snapshot: () => runtime.snapshot(),
        onClose: async () => {
          await runtime.close();
          store.close();
          await logs.close();
        },
      });
      registerRuntimeRoutes(app, runtime);
      for (const signal of ["SIGINT", "SIGTERM"] as const)
        process.once(signal, () => {
          void app.close().then(() => process.exit(0));
        });
      await app.listen({ host: config.host, port: config.port });
      console.log(`PiDone: http://127.0.0.1:${port}`);
    },
  );
await program.parseAsync();
