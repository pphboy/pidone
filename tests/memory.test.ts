import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryService } from "../src/server/memory.js";

describe("memory persistence and boundaries", () => {
  it("persists isolated projects and shared global entries, searches literals, and retains snapshots", () => {
    const dir = mkdtempSync(join(tmpdir(), "memory-test-"));
    let a = new MemoryService(join(dir, "a.sqlite"), join(dir, "global.sqlite"));
    let b = new MemoryService(join(dir, "b.sqlite"), join(dir, "global.sqlite"));
    try {
      const p = a.create({ role: "worker", scope: "project", type: "fact", title: "预览", content: "原型 ZIP archive" });
      const g = a.create({ role: "worker", scope: "global", type: "decision", title: "Global", content: "shared" });
      a.recordRead("T-1", "S-1", "call-1", p);
      a.recordRead("T-1", "S-1", "call-1", p);
      expect(() => a.readForRole("taskLead", p.id)).toThrow();
      expect(() => a.searchForRole("worker", { role: "main", q: "" })).toThrow();
      a.close(); b.close();
      a = new MemoryService(join(dir, "a.sqlite"), join(dir, "global.sqlite"));
      b = new MemoryService(join(dir, "b.sqlite"), join(dir, "global.sqlite"));
      for (const q of ["预览", "原型", "ZIP"]) expect(a.search({ role: "worker", q }).map(x => x.id)).toContain(p.id);
      expect(a.search({ role: "worker", q: "原型", type: "decision" })).toEqual([]);
      expect(b.search({ role: "worker", q: "" }).map(x => x.id)).toEqual([g.id]);
      a.update(p.id, { title: "changed", content: "new", type: "fact", expectedVersion: 1 });
      expect(() => a.update(p.id, { title: "stale", content: "", type: "fact", expectedVersion: 1 })).toThrow();
      expect(() => a.update(p.id, { title: "x", content: "", type: "fact", expectedVersion: 2, scope: "global" })).toThrow();
      a.delete(p.id, 2);
      expect(a.snapshots("T-1")).toMatchObject([{ entry: { content: "原型 ZIP archive" }, available: false }]);
    } finally { a.close(); b.close(); rmSync(dir, { recursive: true, force: true }); }
  });
  it("consumes only bound, current, unexpired proposals once", () => {
    const dir = mkdtempSync(join(tmpdir(), "memory-proposal-"));
    const service = new MemoryService(join(dir, "p.sqlite"), join(dir, "g.sqlite"));
    try {
      const entry = service.create({ role: "worker", scope: "global", type: "fact", title: "old", content: "old" });
      const after = { role: entry.role, scope: entry.scope, type: entry.type, title: "new", content: "new" };
      const expiry = new Date(Date.now() + 60000).toISOString();
      const p = service.propose("S-1", "update", entry, after, expiry);
      expect(() => service.decide(p.id, "S-2", true)).toThrow();
      expect(service.decide(p.id, "S-1", true)?.title).toBe("new");
      expect(() => service.decide(p.id, "S-1", true)).toThrow();
      const current = service.get(entry.id);
      const stale = service.propose("S-1", "delete", current, null, expiry);
      service.update(entry.id, { title: "human", content: "", type: "fact", expectedVersion: current.version });
      expect(() => service.decide(stale.id, "S-1", true)).toThrow();
      expect(service.get(entry.id).title).toBe("human");
      const reject = service.propose("S-1", "delete", service.get(entry.id), null, expiry);
      service.decide(reject.id, "S-1", false);
      expect(() => service.decide(reject.id, "S-1", true)).toThrow();
      expect(() => service.propose("S-1", "create", null, after, new Date(0).toISOString())).toThrow();
    } finally { service.close(); rmSync(dir, { recursive: true, force: true }); }
  });
});
