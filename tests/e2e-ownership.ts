import { request } from "@playwright/test";

// A 200 from an unrelated catch-all route must not admit the test suite.
export default async function verifyOwner() {
  const expected = process.env.PIDONE_E2E_RUN!;
  const http = Number(process.env.PIDONE_E2E_PORT);
  const tls = Number(process.env.PIDONE_E2E_HTTPS_PORT);
  const client = await request.newContext({ ignoreHTTPSErrors: true });
  try {
    const origins = [`http://127.0.0.1:${http}`];
    if (tls) origins.push(`https://127.0.0.1:${tls}`);
    for (const origin of origins) {
      const reply = await client.get(origin + "/__test/ready/" + expected, { maxRedirects: 0 });
      const owner = await reply.json();
      if (!reply.ok() || owner.port !== http || owner.ownership !== expected)
        throw Error("Unexpected Playwright server owner");
    }
  } finally { await client.dispose(); }
}
