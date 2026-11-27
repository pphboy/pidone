// Disposable loopback peers for the native package acceptance test.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:https";
import { join } from "node:path";
import { promisify } from "node:util";
import ssh2 from "ssh2";

const exec = promisify(execFile);
const windows = process.platform === "win32";

async function listen(server) {
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  return server.address().port;
}

async function roundTrip(git, base, remote, url, options, name) {
  const clone = join(base, name);
  await git(base, [...options, "clone", url, clone]);
  const published = await git(remote, ["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "fetch " + name]);
  await git(remote, ["update-ref", "refs/heads/published-" + name, published]);
  await git(clone, [...options, "fetch", "origin"]);
  assert.equal(await git(clone, ["rev-parse", "origin/published-" + name]), published);
  await writeFile(join(clone, name), name);
  await git(clone, ["add", name]);
  await git(clone, ["commit", "-m", name]);
  await git(clone, [...options, "push", "origin", "HEAD:refs/heads/" + name]);
  const listed = await git(clone, [...options, "ls-remote", "origin", "refs/heads/" + name]);
  assert.equal(listed.split(/\s/)[0], await git(clone, ["rev-parse", "HEAD"]));
}

export async function verifyHttps({ base, remote, git, executeGit, openssl }) {
  const trust = join(base, "test-ca");
  await mkdir(trust);
  // Paths are relative to the controller cwd. This works with both MSYS and
  // native Windows openssl and does not add anything to the OS trust store.
  await exec(openssl, ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=PiDone loopback", "-addext", "subjectAltName=IP:127.0.0.1",
    "-keyout", "server.key", "-out", "server.pem"], { cwd: trust });
  const hash = (await exec(openssl, ["x509", "-subject_hash", "-noout", "-in", "server.pem"], { cwd: trust })).stdout.trim();
  await copyFile(join(trust, "server.pem"), join(trust, hash + ".0"));
  const server = createServer({ key: await readFile(join(trust, "server.key")), cert: await readFile(join(trust, "server.pem")) },
    async (req, res) => {
      try {
        const url = new URL(req.url, "https://localhost");
        const advertise = req.method === "GET" && url.pathname === "/remote.git/info/refs";
        const service = advertise ? url.searchParams.get("service") : url.pathname.slice("/remote.git/".length);
        if (!["git-upload-pack", "git-receive-pack"].includes(service) ||
            (!advertise && (req.method !== "POST" || url.pathname !== "/remote.git/" + service))) {
          res.writeHead(404).end();
          return;
        }
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const args = [service.slice(4), "--stateless-rpc", ...(advertise ? ["--advertise-refs"] : []), "."];
        const result = await executeGit(args, { cwd: remote, stdin: Buffer.concat(chunks), timeoutMs: 15000 });
        assert.equal(result.exitCode, 0, result.stderr.toString());
        res.setHeader("content-type", "application/x-" + service + (advertise ? "-advertisement" : "-result"));
        if (advertise) {
          const line = "# service=" + service + "\n";
          res.write((4 + line.length).toString(16).padStart(4, "0") + line + "0000");
        }
        res.end(result.stdout);
      } catch (error) {
        console.error(error);
        res.writeHead(500).end();
      }
    });
  const port = await listen(server);
  try {
    const url = "https://127.0.0.1:" + port + "/remote.git";
    const untrusted = await executeGit(["ls-remote", url], { cwd: base, timeoutMs: 15000 });
    assert.notEqual(untrusted.exitCode, 0, "untrusted test CA accepted");
    assert.match(untrusted.stderr.toString(), /cert|SSL|schannel|trust/i);
    const options = ["-c", "protocol.version=0"];
    if (windows) options.push("-c", "http.schannelUseSSLCAInfo=true", "-c", "http.sslCAInfo=" + join(trust, "server.pem"));
    else options.push("-c", "http.sslCAPath=" + trust);
    await roundTrip(git, base, remote, url, options, "https-roundtrip");
    if (!windows) {
      const cwd = join(base, "https-roundtrip");
      const ca = join(trust, "server.pem");
      const head = await git(remote, ["rev-parse", "HEAD"]);
      const lsRemote = ["-c", "protocol.version=0", "ls-remote", "origin", "HEAD"];
      await git(cwd, ["config", "--global", "http.sslCAInfo", ca]);
      try {
        assert.equal((await git(cwd, lsRemote)).split(/\s/)[0], head);
        await git(cwd, ["config", "--global", "http.sslCAInfo", join(base, "absent.pem")]);
        assert.notEqual((await executeGit(lsRemote, { cwd, timeoutMs: 15000 })).exitCode, 0);
        await git(cwd, ["config", "--local", "http.sslCAInfo", ca]);
        assert.equal((await git(cwd, lsRemote)).split(/\s/)[0], head);
      } finally {
        await git(cwd, ["config", "--global", "--unset", "http.sslCAInfo"]);
      }
    }
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

export async function verifySsh({ base, remote, git, spawnGit }) {
  const hostKey = ssh2.utils.generateKeyPairSync("ed25519");
  const clientKey = ssh2.utils.generateKeyPairSync("ed25519");
  const publicKey = ssh2.utils.parseKey(clientKey.public);
  const live = new Set();
  const server = new ssh2.Server({ hostKeys: [hostKey.private] }, client => {
    live.add(client);
    client.on("close", () => live.delete(client));
    client.on("error", error => console.error("loopback SSH:", error.message));
    client.on("authentication", auth => {
      if (auth.method === "publickey" && auth.username === "tester" &&
          auth.key.data.equals(publicKey.getPublicSSH()) &&
          (!auth.signature || publicKey.verify(auth.blob, auth.signature, auth.hashAlgo) === true)) auth.accept();
      else auth.reject(["publickey"]);
    });
    client.on("ready", () => client.on("session", accept => {
      accept().on("exec", (open, reject, request) => {
        const command = /^git-(upload-pack|receive-pack) '\/remote\.git'$/.exec(request.command);
        if (!command) return reject();
        const channel = open();
        const { child, closed } = spawnGit([command[1], "."], { cwd: remote, timeoutMs: 20000 });
        channel.pipe(child.stdin);
        child.stdout.pipe(channel, { end: false });
        child.stderr.pipe(channel.stderr, { end: false });
        closed.then(code => { channel.exit(code); channel.end(); }, () => { channel.exit(1); channel.end(); });
      });
    }));
  });
  const port = await listen(server);
  try {
    const key = join(base, "test-ssh-key");
    const known = join(base, "known_hosts");
    await writeFile(key, clientKey.private, { mode: 0o600 });
    await writeFile(known, "[127.0.0.1]:" + port + " " + hostKey.public + "\n");
    // core.sshCommand is parsed by Git's shell, including on Windows.
    const quote = value => "'" + value.replaceAll("\\", "/").replaceAll("'", "'\\''") + "'";
    const sshCommand = ["ssh", "-F", "/dev/null", "-i", quote(key),
      "-o", quote("UserKnownHostsFile=" + known.replaceAll("\\", "/")),
      "-o", "StrictHostKeyChecking=yes", "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes"].join(" ");
    await roundTrip(git, base, remote, "ssh://tester@127.0.0.1:" + port + "/remote.git",
      ["-c", "core.sshCommand=" + sshCommand, "-c", "ssh.variant=ssh"], "ssh-roundtrip");
  } finally {
    for (const client of live) client.end();
    await new Promise(resolve => server.close(resolve));
  }
}
