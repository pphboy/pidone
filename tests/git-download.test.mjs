import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { verifiedDownload } from "../scripts/prepare-git.mjs";

it("rejects a bad download or changed cache without accepting or overwriting it", async () => {
  const cache = await mkdtemp(join(tmpdir(), "pidone-git-download-"));
  const asset = Buffer.from("pinned build input");
  const hash = createHash("sha256").update(asset).digest("hex");
  let requests = 0;
  const server = createServer((_req, response) => {
    requests++;
    response.end(requests === 1 ? "wrong input" : asset);
  });
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}/asset.tar.gz`;
    await expect(verifiedDownload(url, hash, cache)).rejects.toThrow("SHA-256");
    expect(await readdir(cache)).toEqual([]);
    const cached = await verifiedDownload(url, hash, cache);
    expect(await verifiedDownload(url, hash, cache)).toBe(cached);
    await writeFile(cached, "changed cache");
    await expect(verifiedDownload(url, hash, cache)).rejects.toThrow("SHA-256");
    expect(requests).toBe(2);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(cache, { recursive: true, force: true });
  }
});
