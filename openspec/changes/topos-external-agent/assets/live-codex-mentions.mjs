// 真实桌面宿主的 @ 入口验收：仅在系统临时目录创建测试仓库。
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { ToposHost } from '../../../../packages/topos-host/dist/host.js';
import { externalRuntimeFor } from '../../../../packages/topos-host/dist/external-agent-runtime.js';
import { upsertExternalProfile } from '../../../../packages/topos-plugin-external-agent/dist/index.js';
import { createNodeProcessSupervisor } from '../../../../packages/topos-plugin-external-agent/dist/node/index.js';

const command = process.argv[2];
const stateFile = process.argv[3];
if (!command || !stateFile || !path.isAbsolute(stateFile)) {
  throw new Error('需要 Codex 路径和仓库之外的绝对状态文件路径。');
}
const print = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const home = await mkdtemp(path.join(os.tmpdir(), 'topos-live-mentions-'));
const native = createNodeProcessSupervisor();
let cancelNext = false;
let cancelled = false;
const supervisor = {
  dispose: () => native.dispose(),
  launch: (options) =>
    native.launch({
      ...options,
      stdout(bytes) {
        options.stdout(bytes);
        if (cancelNext && bytes.toString().includes('"method":"turn/started"')) {
          cancelNext = false;
          cancelled = true;
          host.interruptSession('parent');
        }
      },
    }),
};
const host = new ToposHost({ home, homedir: home, externalSupervisor: supervisor });
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
let project;
const git = (...args) =>
  execFileSync('git', args, { cwd: project, env, windowsHide: true }).toString().trim();
async function until(read, accept, label) {
  const deadline = Date.now() + 240000;
  while (Date.now() < deadline) {
    const value = await read();
    if (accept(value)) {
      return value;
    }
    // 按状态轮询；延时只作为 tick，不能替代完成条件。
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`验收等待超时：${label}`);
}
try {
  await host.createWorkspace('workspace', '临时验收');
  host.selectWorkspace('workspace');
  await host.createSession('parent', 'workspace');
  project = (await host.workspaceOf('workspace')).scope.root;
  if (!path.resolve(project).startsWith(`${path.resolve(home)}${path.sep}`)) {
    throw new Error('验收工作目录必须位于本次临时目录内。');
  }
  await mkdir(project, { recursive: true });
  git('init', '-b', 'main');
  git('config', 'user.name', 'Topos Test');
  git('config', 'user.email', 'tester@localhost');
  await writeFile(path.join(project, 'README.md'), '临时验收\n');
  git('add', '.');
  git('commit', '-m', '初始化临时验收仓库');
  const baseline = git('rev-parse', 'HEAD');
  await upsertExternalProfile(host.process.docs, {
    id: 'codex',
    name: 'Codex',
    provider: 'codex',
    command,
    enabled: true,
    model: 'gpt-5.4-mini',
  });
  const runtime = externalRuntimeFor(host);
  let providerSessionId;
  const prompts = [
    '在当前目录创建 proof.txt，精确写入 alpha。不要提交，不要读取目录之外的文件。完成后简短报告。',
    '继续同一任务，把 proof.txt 精确改为 beta。不要提交，简短报告。',
    '检查 proof.txt，等待下一步指令，不修改文件。',
    '继续同一任务，把 proof.txt 精确改为 gamma。不要提交，简短报告。',
  ];
  for (const [index, prompt] of prompts.entries()) {
    cancelNext = index === 2;
    await host.submit('parent', `@agent{codex|Codex} ${prompt}`, 'read-only');
    if (index === 0) {
      await until(
        () => host.requests.list('parent'),
        (items) => items.length === 1,
        '任务授权',
      );
      host.requests.answer('parent', host.requests.list('parent')[0].id, {
        type: 'input',
        outcome: 'answered',
        choiceId: 'authorize-task',
      });
    }
    await until(
      () => host.sessions.require('parent').phase,
      (phase) => phase === 'idle' || phase === 'error',
      '本轮完成',
    );
    const tasks = await runtime.manager.repository.list('parent', 'workspace');
    const task = tasks[0];
    if (tasks.length !== 1 || task.status !== (index === 2 ? 'cancelled' : 'completed')) {
      throw new Error(`外部任务终态异常：${task?.status}`);
    }
    providerSessionId ??= task.providerSessionId;
    if (!providerSessionId || providerSessionId !== task.providerSessionId) {
      throw new Error('未复用 Provider 会话');
    }
    print({ stage: 'turn', index, status: task.status, sameProviderSession: true });
  }
  const task = (await runtime.manager.repository.list('parent', 'workspace'))[0];
  const preview = await runtime.manager.options.workspace.diff(task.directory);
  const records = await (await runtime.openSession('workspace', 'parent')).log.records();
  const results = records.filter(
    (record) =>
      record.value.type === 'extension' && record.value.extType === 'topos.external-agent.result',
  );
  if (
    !cancelled ||
    results.length !== 4 ||
    git('status', '--porcelain') !== '' ||
    git('rev-parse', 'HEAD') !== baseline ||
    (await readFile(path.join(task.directory.cwd, 'proof.txt'), 'utf8')).trim() !== 'gamma'
  ) {
    throw new Error('取消、投递或隔离验收失败');
  }
  const state = {
    home,
    project,
    taskId: task.id,
    sessionId: 'parent',
    workspaceId: 'workspace',
    cwd: task.directory.cwd,
    providerSessionId,
    baseline,
    fingerprint: preview.fingerprint,
  };
  await writeFile(stateFile, JSON.stringify(state, null, 2));
  await writeFile(path.join(home, 'review.json'), JSON.stringify(preview, null, 2));
  print({
    stage: 'verified',
    home,
    sourceClean: true,
    persistentResults: results.length,
    files: preview.files,
    patch: preview.patch,
  });
} finally {
  await host.closeExternalAgents();
  host.dispose();
}
