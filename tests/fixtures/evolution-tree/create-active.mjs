// Deterministic real-Git graph for the tree revision 2 active scenario.
// Usage: node tests/fixtures/evolution-tree/create-active.mjs <empty-output-directory>
// The output is controlled fixture data, not Agent output or delivery evidence.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

const dir = process.argv[2] && resolve(process.argv[2]);
if (!dir) throw new Error('Provide an empty output directory');
mkdirSync(dir, { recursive: true });
if (readdirSync(dir).length) throw new Error(`Output directory must be empty: ${dir}`);
const repo = join(dir, 'repo');
mkdirSync(repo);
const git = (args, options = {}) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', ...options }).trim();
git(['init', '-q', '--initial-branch=main']);
const tree = git(['mktree'], { input: '' });
let minute = 0;
const updates = [];
function commit(message, parents, project) {
  const date = new Date(Date.UTC(2026, 0, 1, 10, minute++)).toISOString();
  const env = { ...process.env, GIT_AUTHOR_NAME: 'Evolution Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_NAME: 'Evolution Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  const id = git(['-c', 'commit.gpgsign=false', 'commit-tree', tree, ...parents.flatMap(p => ['-p', p]), '-m', message], { env });
  updates.push({ id, parentIds: parents, createdAt: date, project });
  return id;
}
const root = commit('project root', [], true);
const doneTip = commit('completed work', [root], false);
const merge = commit('integrate completed work', [root, doneTip], true);
// Distinct earlier mainline starts, ordered just as the reference active rows.
const issueBase = commit('project after integration', [merge], true);
const pauseBase = commit('project before paused work', [issueBase], true);
const workerBase = commit('project before worker log work', [pauseBase], true);
const shared = commit('shared base for parallel work', [workerBase], true);
const rows = [
  ['T-active-done', '统一接口异常提示', 'completed', root, doneTip, merge],
  ['T-active-drag', '优化聊天栏拖动', 'running', shared],
  ['T-active-browser', '补齐浏览器回归', 'running', shared],
  ['T-active-worker', '优化 Worker 日志', 'running', workerBase],
  ['T-active-model', '整理模型配置说明', 'paused', pauseBase],
  ['T-active-receipt', '修复交付回执', 'failed', issueBase],
];
const tasks = [], histories = [];
for (let i = 0; i < rows.length; i++) {
  const [id, title, status, base, existingTip, integration] = rows[i];
  const tip = existingTip ?? commit(title, [base], false);
  const createdAt = new Date(Date.UTC(2026, 0, 1, 10, i)).toISOString();
  tasks.push({ id, title, status, implementationStarted: true, createdAt, updatedAt: createdAt });
  histories.push({ taskId: id, baseId: base, tipId: integration ?? tip, integrationId: integration ?? null, updateIds: [tip], historyUnavailable: false });
  git(['update-ref', `refs/fixture/${id}`, tip]);
}
const createdAt = '2026-01-01T10:09:00.000Z';
tasks.push({ id: 'T-active-unlinked', title: '准备发布验证', status: 'running', implementationStarted: true, createdAt, updatedAt: createdAt });
histories.push({ taskId: 'T-active-unlinked', baseId: null, tipId: null, integrationId: null, updateIds: [], historyUnavailable: false });
git(['update-ref', 'refs/heads/main', shared]);
const fixture = { tasks, evolution: { projectTipId: shared, updates, tasks: histories } };
writeFileSync(join(dir, 'active.json'), JSON.stringify(fixture, null, 2) + '\n');
writeFileSync(join(dir, 'README.txt'), 'Controlled deterministic Git fixture. No Agent output is generated. refs/fixture/* retain every work tip. The two parallel running rows share the same real parent.\n');
console.log(`Created ${join(dir, 'active.json')} and real Git repository ${repo}`);
