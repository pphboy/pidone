import { request, type RequestListener } from "node:http";
import { isPrototypeAddress, isPrototypeSubresource } from "../src/shared/prototype.ts";

function isSandboxedPrototypeRead(method?: string, url?: string): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  const match = /^\/api\/projects\/P-[a-f0-9]{12}\/prototypes\/([^/]+)\/([^/]+)\/([^/]+)\/files\/(.+)$/.exec(
    url?.split("?", 1)[0] ?? "",
  );
  if (!match) return false;
  const [, owner, id, name, file] = match;
  try {
    return (
      isPrototypeAddress(owner!, id!, name!) &&
      isPrototypeSubresource(decodeURIComponent(file!))
    );
  } catch {
    return false;
  }
}

export function previewHttpsProxy(
  authority: string,
  upstreamPort: number,
): RequestListener {
  const origin = `https://${authority}`;
  const upstreamHost = `127.0.0.1:${upstreamPort}`;
  return (incoming, outgoing) => {
    const source = incoming.headers.origin;
    if (
      incoming.headers.host !== authority ||
      (source && source !== origin &&
        !(source === "null" && isSandboxedPrototypeRead(incoming.method, incoming.url)))
    ) {
      outgoing.writeHead(403, { "content-type": "application/json" });
      outgoing.end(JSON.stringify({ code: "INVALID_ACCESS_SOURCE" }));
      return;
    }

    const headers = { ...incoming.headers, host: upstreamHost };
    if (source === origin) headers.origin = `http://${upstreamHost}`;
    const upstream = request({
      hostname: "127.0.0.1",
      port: upstreamPort,
      method: incoming.method,
      path: incoming.url,
      headers,
    }, (response) => {
      outgoing.writeHead(response.statusCode ?? 502, response.headers);
      outgoing.flushHeaders();
      response.pipe(outgoing);
      response.on("error", () => outgoing.destroy());
      response.on("aborted", () => outgoing.destroy());
    });
    upstream.on("error", () => {
      if (outgoing.headersSent) {
        outgoing.destroy();
        return;
      }
      outgoing.writeHead(502, { "content-type": "application/json" });
      outgoing.end(JSON.stringify({ code: "BACKEND_UNAVAILABLE" }));
    });
    incoming.on("aborted", () => upstream.destroy());
    outgoing.on("close", () => upstream.destroy());
    incoming.pipe(upstream);
  };
}
