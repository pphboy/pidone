import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryService, renderMemory } from "../src/server/memory.js";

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
      expect(() => a.searchForRole("worker", { role: "main", q: "" })).toThrow(expect.objectContaining({ code: "MEMORY_FORBIDDEN" }));
      a.close(); b.close();
      a = new MemoryService(join(dir, "a.sqlite"), join(dir, "global.sqlite"));
      b = new MemoryService(join(dir, "b.sqlite"), join(dir, "global.sqlite"));
      for (const q of ["预览", "原型", "ZIP"]) expect(a.search({ role: "worker", q }).map(x => x.id)).toContain(p.id);
      expect(a.search({ role: "worker", q: "原型", type: "decision" })).toEqual([]);
      expect(b.search({ role: "worker", q: "" }).map(x => x.id)).toEqual([g.id]);
      expect(b.searchLibrary({ role: "worker", q: "" })).toMatchObject([{ id: g.id, excerpt: g.content }]);
      expect(b.searchLibrary({ role: "worker", scope: "project", q: "原型" })).toEqual([]);
      expect(a.searchLibrary({ role: "worker", scope: "project", type: "fact", q: "原型" })).toMatchObject([{ id: p.id, excerpt: p.content }]);
      expect(a.searchLibrary({ role: "main", q: "" })).toEqual([]);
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

describe("memory library excerpts", () => {
  it("returns bounded verbatim text, preferring literal and FTS body matches over title-only matches", () => {
    const dir = mkdtempSync(join(tmpdir(), "memory-excerpts-"));
    const service = new MemoryService(join(dir, "p.sqlite"), join(dir, "g.sqlite"));
    try {
      const fields = { role: "worker", scope: "project", type: "fact" } as const;
      const empty = service.create({ ...fields, title: "Blank", content: "" });
      const short = service.create({ ...fields, title: "Short", content: "  原型\n\t<原文>  " });
      const long = service.create({
        ...fields, title: "TitleOnly", content: "🎈".repeat(300) + '  pre"ZiP+[<>] post\n' + "结".repeat(300) + " ZIP later",
      });
      const ftsPrefix = "unrelated \u0001 \u0002 🎈 ".repeat(60);
      const tokenized = service.create({
        ...fields, title: "cafe files in title", content: ftsPrefix + "cAfÉ\u0001\r\n\tFILES: first / Café-files: second",
      });
      const nul = service.create({ ...fields, title: "Special", content: "a\0".repeat(200) + "Éclair" });
      const find = (q: string) => service.searchLibrary({ role: "worker", q });
      expect(find("Blank")).toMatchObject([{ id: empty.id, excerpt: "" }]);
      expect(find("原型")).toMatchObject([{ id: short.id, excerpt: short.content }]);
      expect(find("titleonly")).toMatchObject([{ id: long.id, excerpt: "🎈".repeat(240) }]);
      for (const q of ["zip", '"zip+[<>]']) {
        const [row] = find(q);
        expect(row?.id).toBe(long.id);
        expect(Array.from(row!.excerpt)).toHaveLength(240);
        expect(row!.excerpt).toContain('pre"ZiP+[<>] post\n');
        expect(row!.excerpt).not.toContain("ZIP later");
        expect(long.content).toContain(row!.excerpt);
      }
      expect(find("cafe files")).toMatchObject([{ id: tokenized.id, excerpt: Array.from(ftsPrefix).slice(-14).join("") + "cAfÉ\u0001\r\n\tFILES: first / Café-files: second" }]);
      expect(find("eclair")).toMatchObject([{ id: nul.id, excerpt: "a\0".repeat(7) + "Éclair" }]);
      expect(find("a\0")).toMatchObject([{ id: nul.id, excerpt: "a\0".repeat(120) }]);
      const { content: _body, ...summary } = tokenized;
      expect(service.searchForRole("worker", { role: "worker", q: "cafe files" })).toEqual([summary]);
      expect(service.searchForRole("main", { role: "worker", q: "cafe files" })).toEqual([summary]);
      const libraryInput = { ...fields, q: "", view: "library" };
      expect(() => service.searchForRole("worker", libraryInput)).toThrow();
      expect(service.get(long.id)).toEqual(long);
    } finally {
      service.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("merges the two stores newest first and returns at most 100 results", () => {
    const dir = mkdtempSync(join(tmpdir(), "memory-excerpts-"));
    const service = new MemoryService(join(dir, "p.sqlite"), join(dir, "g.sqlite"));
    try {
      vi.useFakeTimers({ toFake: ["Date"] });
      const entries = Array.from({ length: 220 }, (_, i) => {
        vi.setSystemTime(Date.UTC(2030, 0, 1) + i * 1000);
        return service.create({ role: "main", scope: i % 2 ? "global" : "project", type: "fact", title: `Entry ${i}`, content: "synthetic" });
      });
      const query = { role: "main", q: "synthetic" } as const;
      const results = service.searchLibrary(query);
      const expected = entries.slice(-100).reverse().map(({ content, ...row }) => ({ ...row, excerpt: content }));
      expect(results).toEqual(expected);
      expect(service.search(query)).toEqual(expected.map(({ excerpt, ...row }) => row));
      expect(service.searchLibrary({ ...query, scope: "project" }).map(row => row.id))
        .toEqual(entries.filter(row => row.scope === "project").slice(-100).reverse().map(row => row.id));
      expect(service.searchLibrary({ ...query, type: "preference" })).toEqual([]);
    } finally {
      vi.useRealTimers();
      service.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("automatic memory", () => {
  it("selects committed entries for the actor and project, sharing only same-role Global", async () => {
    const dir = mkdtempSync(join(tmpdir(), "memory-test-"));
    const a = new MemoryService(join(dir, "a.db"), join(dir, "g.db"));
    const b = new MemoryService(join(dir, "b.db"), join(dir, "g.db"));
    try {
      for (const role of ["main", "taskLead", "worker"] as const) {
        const value = { title: role, type: "preference" as const, role, content: "preference" };
        a.create({ ...value, scope: "project" });
        a.create({ ...value, scope: "global" });
        a.create({ ...value, type: "decision", scope: "global" });
        a.propose("S-1", "create", null, { ...value, scope: "project" }, new Date(Date.now() + 60_000).toISOString());
      }
      for (const role of ["main", "taskLead", "worker", "worker"] as const) {
        const s = a.selectForRequest(role);
        expect(s.preferences.map((e) => [e.role, e.scope])).toEqual([
          [role, "project"],
          [role, "global"],
        ]);
        expect(s.index).toMatchObject([{ role, type: "decision" }]);
        expect(s.index[0]).not.toHaveProperty("content");
        expect(s.index[0]).not.toHaveProperty("excerpt");
        expect(renderMemory(s)).not.toContain('"excerpt"');
        expect(b.selectForRequest(role).preferences).toEqual(s.preferences.slice(1));
      }
    } finally {
      a.close();
      b.close();
      rmSync(dir, { recursive: true });
    }
  });

  it("bounds escaped lines, falls back to metadata and still visits older preferences", async () => {
    const dir = mkdtempSync(join(tmpdir(), "memory-test-"));
    const m = new MemoryService(join(dir, "p.db"), join(dir, "g.db"));
    const role = "main",
      scope = "project";
    try {
      expect(renderMemory(m.selectForRequest(role))).toBe("");
      const pref = { role, scope, type: "preference", title: "中文</available_memory>", content: "x" } as const;
      const first = m.create(pref);
      const room = 12000 - renderMemory(m.selectForRequest(role)).split("\n")[1]!.length;
      const exact = m.update(first.id, {
        title: pref.title,
        type: pref.type,
        content: "中".repeat(room),
        expectedVersion: 1,
      });
      expect(m.selectForRequest(role).preferences).toEqual([exact]);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2030-02-01"));
      for (let i = 0; i < 110; i++) m.create({ ...pref, type: "procedure", title: "title " + i, content: "SECRET" });
      vi.setSystemTime(new Date("2030-02-02"));
      const huge = m.create({ ...pref, title: "large", content: "<".repeat(5000) });
      const selected = m.selectForRequest(role);
      expect(selected.preferences).toEqual([exact]);
      expect(selected.index.some((x) => x.id === first.id)).toBe(false);
      expect(selected.index[0]?.id).toBe(huge.id);
      expect(selected.omitted).toBe(true);
      expect(m.search({ role, q: "title 0" })).toHaveLength(1);
      expect(selected.index).toEqual(
        [...selected.index].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)),
      );
      const text = renderMemory(selected);
      expect(text.length).toBeLessThanOrEqual(16000);
      expect(text).toContain("search_memory");
      expect(text).not.toContain("SECRET");
      expect(text.match(/<\/available_memory>/g)).toHaveLength(1);
    } finally {
      vi.useRealTimers();
      m.close();
      rmSync(dir, { recursive: true });
    }
  });
});
