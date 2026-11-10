import { it, expect } from "vitest";
import { buildServer } from "../src/server/app.js";
import { serverConfig } from "../src/server/config.js";
import { Store } from "../src/server/store.js";
import { tempDir } from "./helpers.js";

it("serves actual empty state and rejects untrusted browser origins and invalid cursors", async () => {
  const root = await tempDir(),
    store = new Store(":memory:");
  const config = serverConfig(root, root, 4310);
  const app = await buildServer(config, store, { logger: false });
  const headers = { host: "127.0.0.1:4310", origin: "http://127.0.0.1:4310" };
  expect((await app.inject({ url: "/api/health", headers })).statusCode).toBe(
    200,
  );
  expect(
    (await app.inject({ url: "/api/snapshot", headers })).json().tasks,
  ).toEqual([]);
  expect(
    (
      await app.inject({
        url: "/api/snapshot",
        headers: { ...headers, origin: "https://untrusted.example" },
      })
    ).statusCode,
  ).toBe(403);
  expect(
    (
      await app.inject({
        url: "/api/health",
        headers: { host: "untrusted.example:4310" },
      })
    ).statusCode,
  ).toBe(403);
  expect(
    (await app.inject({ url: "/api/events?after=invalid", headers }))
      .statusCode,
  ).toBe(400);
  await app.close();
  store.close();
});
