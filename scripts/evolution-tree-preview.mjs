// Read-only controlled comparison server. Fixture data is not live Agent evidence.
import { createServer, request } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join, extname } from 'node:path';
import { tmpdir } from 'node:os';

const port = Number(process.env.PORT || 4497), host = process.env.HOST || '127.0.0.1';
const upstream = Number(process.env.EVOLUTION_UPSTREAM_PORT || 4496);
const work = await mkdtemp(join(tmpdir(), 'evolution-preview-'));
execFileSync(process.execPath, ['tests/fixtures/evolution-tree/create-active.mjs', join(work, 'active')], { stdio: 'ignore' });
const history = JSON.parse(await readFile('tests/fixtures/evolution-tree/history-820a580.json', 'utf8'));
const active = JSON.parse(await readFile(join(work, 'active/active.json'), 'utf8'));
const child = spawn('pnpm', ['exec', 'tsx', 'tests/e2e-server.ts'], { env: { ...process.env, PIDONE_E2E_PORT: String(upstream), HOST: '127.0.0.1' }, stdio: 'inherit' });
let baseline;
for (let i = 0; i < 120; i++) {
  try { const r = await fetch(`http://127.0.0.1:${upstream}/api/projects/P-000000000001/snapshot`); baseline = await r.json(); break; } catch { await new Promise(r => setTimeout(r, 250)); }
}
if (!baseline) { child.kill(); throw new Error('Fixture server failed to start'); }
const old = '/home/p/Project/pi-done/.pidone/4313-builds/820a580/dist/web';
const roots = { old, new: resolve('dist/web') };
const task = t => ({ confirmedGoal: '受控演进验证数据', criteria: [], attachmentIds: [], tags: [], originMainSessionId: baseline.sessions[0].id, relatedTaskId: null, goalRevision: 1, phase: '', pauseReason: null, worktree: null, changeName: '', changeRoot: null, baseSha: null, baseBranch: null, commitSha: null, mergeSha: null, artifacts: {}, result: null, deletedAt: null, ...t });
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const cookies = Object.fromEntries((req.headers.cookie || '').split('; ').filter(Boolean).map(v => v.split('=')));
  const scene = ['active', 'history'].includes(url.searchParams.get('scene')) ? url.searchParams.get('scene') : cookies.scene || 'history';
  const build = ['old', 'new'].includes(url.searchParams.get('build')) ? url.searchParams.get('build') : cookies.build || 'new';
  const projectPage='/projects/P-000000000001', api='/api'+projectPage;
  if (url.pathname === '/' || url.pathname === projectPage) res.setHeader('Set-Cookie', [`scene=${scene}; Path=/; SameSite=Lax`, `build=${build}; Path=/; SameSite=Lax`]);
  // The historical build is immutable. Normalize its read-only fixture requests here only.
  const path = build==='old' && url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/projects') ? api+url.pathname.slice(4) : url.pathname;
  const data = scene === 'active' ? active : history;
  const json = value => { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); };
  if (path === api+'/snapshot') return json({ ...baseline, project: '演进验证夹具', tasks: data.tasks.map(task), busySessionIds: [] });
  if (path === api+'/evolution') return json(data.evolution);
  const match = /^\/api\/projects\/P-000000000001\/tasks\/([^/]+)$/.exec(path);
  if (match) { const found = data.tasks.find(t => t.id === decodeURIComponent(match[1])); if (!found) { res.writeHead(404); return res.end(); } return json({ ...task(found), todos: [], executions: [], events: [], checks: [] }); }
  if (path===api || path.startsWith(api+'/')) {
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); return res.end(); }
    const proxy = request({ hostname: '127.0.0.1', port: upstream, path: path+url.search, method: req.method, headers: { ...req.headers, host: '127.0.0.1:'+upstream } }, response => { res.writeHead(response.statusCode, response.headers); response.pipe(res); });
    proxy.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); }); req.pipe(proxy); return;
  }
  const root = roots[build];
  const file = resolve(root, '.' + (url.pathname === '/' || url.pathname === projectPage ? '/index.html' : url.pathname));
  if (!file.startsWith(root + '/')) { res.writeHead(403); return res.end(); }
  try { const contents = await readFile(file); res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(contents); }
  catch { res.writeHead(404); res.end(); }
});
server.listen(port, host, () => console.log(`Controlled fixture: http://${host}:${port}/projects/P-000000000001?scene=history&build=new (also scene=active, build=old)`));
const shutdown = async () => { server.close(); child.kill('SIGTERM'); await rm(work, { recursive: true, force: true }); process.exit(); };
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
