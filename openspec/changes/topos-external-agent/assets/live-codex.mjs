const print = (value) => process.stdout.write(`${value}\n`);
// 在临时仓库中验证真实 CLI。测试数据保留供人工审阅，不触碰项目源码。
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const { parseArgs } = await import(
  pathToFileURL(path.join(root, 'packages/topos-cli/dist/commands/args.js'))
);
const { runCommand } = await import(
  pathToFileURL(path.join(root, 'packages/topos-cli/dist/commands/run.js'))
);
const { externalAgentCommand } = await import(
  pathToFileURL(path.join(root, 'packages/topos-cli/dist/commands/external-agent.js'))
);
const temp = await mkdtemp(path.join(os.tmpdir(), 'topos-live-codex-'));
const project = path.join(temp, 'repository');
await mkdir(project);
const gitEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)),
);
const git = (...args) =>
  execFileSync('git', args, { cwd: project, env: gitEnv, windowsHide: true }).toString().trim();
git('init', '-b', 'main');
git('config', 'user.name', 'Topos');
git('config', 'user.email', '***@***');
await writeFile(path.join(project, 'README.md'), '真实外部执行验收\n');
git('add', '.');
git('commit', '-m', '初始化外部执行验收仓库');
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('TOPOS_')),
);
env.TOPOS_HOME = path.join(temp, 'home');
const stateFile = process.argv[3];
if (!stateFile || !path.isAbsolute(stateFile)) {
  throw new Error('需要指定仓库之外的绝对状态文件路径。');
}
const state = {
  temp,
  project,
  home: env.TOPOS_HOME,
  sessionId: 'live-codex',
  baseline: git('rev-parse', 'HEAD'),
};
await mkdir(path.dirname(stateFile), { recursive: true });
await writeFile(stateFile, JSON.stringify(state, null, 2));
const output = [];
const io = { out: (text) => output.push(text), err: (text) => output.push(text) };
const deps = {
  env,
  io,
  connect: async () => {
    throw new Error('不得走主模型');
  },
};
const command = process.argv[2];
if (!command) {
  throw new Error('需要指定已安装的 Codex 程序路径。');
}
await externalAgentCommand(
  {
    kind: 'external-agent',
    action: 'upsert',
    profile: {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      command,
      enabled: true,
      model: 'gpt-5.4-mini',
    },
  },
  deps,
);
for (const [index, prompt] of [
  '在当前目录创建 proof.txt，只写入 alpha。不要提交，不要读取目录之外的文件。完成后简短报告。',
  '继续上一任务，把同一 proof.txt 的内容精确改为 beta。不要提交。简短报告。',
].entries()) {
  output.length = 0;
  const args = parseArgs([
    'run',
    prompt,
    '--session',
    state.sessionId,
    '--agent',
    'codex',
    '--project',
    project,
    '--json',
    '--authorize-external-task',
  ]);
  const code = await runCommand(args, deps);
  await writeFile(path.join(temp, `turn-${index + 1}.jsonl`), output.join('\n'));
  print(JSON.stringify({ stage: 'turn', index, code, temp }));
  if (code !== 0) {
    throw new Error('真实执行失败，日志已写入临时目录。');
  }
}
output.length = 0;
await externalAgentCommand({ kind: 'external-agent', action: 'tasks' }, deps);
const tasks = JSON.parse(output.join(''));
const task = tasks.find((item) => item.sessionId === state.sessionId);
if (!task) {
  throw new Error('没有持久化任务');
}
state.taskId = task.id;
state.providerSessionId = task.providerSessionId;
state.cwd = task.directory.cwd;
await writeFile(stateFile, JSON.stringify(state, null, 2));
const actual = await readFile(path.join(state.cwd, 'proof.txt'), 'utf8');
if (actual.trim() !== 'beta' || git('status', '--porcelain') !== '') {
  throw new Error('隔离或恢复验收失败');
}
print(JSON.stringify({ stage: 'verified', ...state, content: actual.trim(), sourceClean: true }));
