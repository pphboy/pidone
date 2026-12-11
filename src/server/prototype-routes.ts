import type { FastifyInstance, FastifyRequest } from "fastify";
import { basename, extname } from "node:path";
import { randomBytes } from "node:crypto";
import { isPrototypeAddress, isPrototypeSubresource, prototypePath, reviewedPrototypeAddress } from "../shared/prototype.js";
import { fingerprint, prototypeTypes } from "./prototype-files.js";
import { projectRuntime, projectApiPrefix } from "./project-request.js";
import { projectIdSchema } from "../shared/projects.js";
import { AppError } from "./store.js";

type Params = { projectId: string; owner: string; id: string; name: string; "*": string };
const route = "/prototypes/:owner/:id/:name";
const filesRoute = route + "/files/*";
const missing = () =>
  new AppError(404, "PROTOTYPE_UNAVAILABLE", "原型目录或文件不可用");

export function isSandboxedPrototypeRead(request: FastifyRequest): boolean {
  if (
    request.routeOptions.url !== projectApiPrefix + filesRoute ||
    (request.method !== "GET" && request.method !== "HEAD")
  ) return false;
  const { projectId, owner, id, name, "*": file } = request.params as Params;
  return (
    projectIdSchema.safeParse(projectId).success &&
    isPrototypeAddress(owner, id, name) &&
    isPrototypeSubresource(file)
  );
}

export function registerPrototypeRoutes(
  app: FastifyInstance,
) {
  function reference(req: FastifyRequest<{ Params: Params }>) {
    const runtime = projectRuntime(req);
    const { owner, id, name } = req.params;
    const path = prototypePath.parse(`${owner}/${id}/attachments/${name}/`);
    const ref =
      owner === "sessions"
        ? runtime.store.prototypeSources(id).refs.get(path)
        : runtime.store.taskPrototype(path);
    if (ref) return ref;
    throw missing();
  }
  function readPrototype(req: FastifyRequest<{ Params: Params }>) {
    const runtime = projectRuntime(req);
    const { owner, id, name } = req.params;
    if (owner === "reviews") {
      const review = reviewedPrototypeAddress(owner, id, name);
      if (!review) throw missing();
      const proposal = runtime.store.reviewProposal(id, review.proposalId);
      const ref = proposal?.review && proposal.prototypes?.[review.index];
      if (!ref) throw missing();
      const files = runtime.prototypeFiles.read(ref);
      if (fingerprint(files) !== proposal.prototypeDigests?.[ref.path])
        throw new AppError(409, "PROPOSAL_CHANGED", `原型工件已变化：${ref.title}，请重新发布提案`);
      return { ref, files };
    }
    const ref = reference(req);
    return { ref, files: runtime.prototypeFiles.read(ref) };
  }

  app.get<{ Params: Params }>(route + "/info", (req, reply) => {
    const runtime = projectRuntime(req);
    const { files } = readPrototype(req);
    return reply.header("Cache-Control", "no-store").send({
      ...(req.params.owner === "tasks" &&
      runtime.store.raw
        .prepare("SELECT id FROM tasks WHERE id=?")
        .get(req.params.id)
        ? { taskId: req.params.id }
        : {}),
      files: files.map((f) => f.name),
      updatedAt: new Date(Math.max(...files.map((f) => f.mtime))).toISOString(),
    });
  });
  app.get<{ Params: Params }>(route + "/source/*", (req, reply) => {
    const file = readPrototype(req).files.find((f) => f.name === req.params["*"]);
    if (!file || !/\.(html|js|css|svg)$/.test(file.name)) throw missing();
    return reply
      .header("Cache-Control", "no-store")
      .send({ text: file.bytes.toString("utf8") });
  });
  app.get<{ Params: Params }>(route + "/archive", (req, reply) => {
    const runtime = projectRuntime(req);
    const { ref, files } = readPrototype(req);
    return reply
      .type("application/zip")
      .header("Cache-Control", "no-store")
      .header(
        "Content-Disposition",
        `attachment; filename="${basename(ref.path)}.zip"`,
      )
      .send(runtime.prototypeFiles.archive(ref, files));
  });
  app.get<{ Params: Params }>(filesRoute, (req, reply) => {
    const file = readPrototype(req).files.find((f) => f.name === req.params["*"]);
    if (!file) throw missing();
    const nonce = randomBytes(16).toString("base64");
    const rules = (source: string) =>
      `default-src 'none'; script-src ${source} 'nonce-${nonce}'; style-src ${source} 'unsafe-inline'; img-src ${source} data:; font-src ${source}; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'`;
    reply
      .header("Cache-Control", "no-store")
      .header("X-Content-Type-Options", "nosniff")
      .header("Referrer-Policy", "no-referrer")
      .header(
        "Content-Security-Policy",
        "sandbox allow-scripts; " +
          (file.name === "index.html" ? rules("'self'") : "default-src 'none'"),
      )
      .type(prototypeTypes[extname(file.name).toLowerCase()]!);
    if (file.name !== "index.html") return reply.send(file.bytes);
    // The preview bridge exists only in the served response. The exported
    // document runs independently; its authored doctype stays in first position.
    // A reverse proxy can change both origin and scheme. Bind the stricter
    // subresource policy to the document's real URL, before authored markup.
    const directoryPolicy = JSON.stringify(rules("DIRECTORY"));
    const bridge = `<script nonce="${nonce}">(() => {
      const policy = document.createElement("meta");
      policy.httpEquiv = "Content-Security-Policy";
      policy.content = ${directoryPolicy}.replaceAll("DIRECTORY", new URL(".", location.href).href);
      document.head.append(policy);

      let view = {};
      try { view = JSON.parse(decodeURIComponent(location.hash.slice(1))); } catch {}
      window.piPreview = {
        view,
        setView(value) {
          this.view = value;
          parent.postMessage({ type: "pidone-preview-view", view: value }, "*");
        },
      };
      addEventListener("keydown", (event) => {
        if (event.isTrusted && event.key === "Escape")
          parent.postMessage({ type: "pidone-preview-escape" }, "*");
      });

      let reported = false;
      let observer;
      function report(type) {
        if (reported) return;
        reported = true;
        observer?.disconnect();
        removeEventListener("error", startupError, true);
        removeEventListener("unhandledrejection", fail);
        parent.postMessage({ type }, "*");
      }
      function fail() { report("pidone-preview-error"); }
      function startupError({ target, isTrusted, message }) {
        // Undelivered resize notifications can be retried during the next rendering update.
        if (
          target === window && isTrusted &&
          message === "ResizeObserver loop completed with undelivered notifications."
        ) return;
        if (target === window || target?.matches?.('script, link[rel~="stylesheet"], img, image')) fail();
      }
      addEventListener("error", startupError, true);
      addEventListener("unhandledrejection", fail);

      function checkContent() {
        const body = document.body;
        if (!body?.getClientRects().length) return;
        const visible = (element) => {
          const bounds = element.getBoundingClientRect();
          return bounds.width > 0 && bounds.height > 0 &&
            (element.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ??
              getComputedStyle(element).visibility === "visible");
        };
        if ((visible(body) && body.innerText.trim()) ||
            Array.from(body.querySelectorAll("img, svg, canvas, button, input, select, textarea, hr, progress, meter")).some(visible))
          report("pidone-preview-ready");
      }

      addEventListener("load", () => {
        if (reported) return;
        observer = new MutationObserver(checkContent);
        observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true });
        checkContent();
      }, { once: true });
    })();</script>`;
    return reply.send(
      file.bytes
        .toString("utf8")
        .replace(
          /^(\s*(?:<!--[\s\S]*?-->\s*)*(?:<!doctype[^>]*>)?)/i,
          "$1" + bridge,
        ),
    );
  });
}
