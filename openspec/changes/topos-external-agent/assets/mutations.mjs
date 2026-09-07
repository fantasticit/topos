const print = (value) => process.stdout.write(`${value}\n`);
import { readFile, writeFile, unlink, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const assets = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(assets, '../../../../packages/topos-plugin-external-agent');
const vitest = path.join(packageRoot, 'node_modules/vitest/vitest.mjs');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const cases = [
  {
    name: 'authorization',
    file: 'authorization.ts',
    test: 'test/providers/failure-contract.test.ts',
    from: '!signal?.aborted && answer.outcome',
    to: 'answer.outcome',
  },
  {
    name: 'resume',
    file: 'providers/codex.ts',
    test: 'test/providers/codex.test.ts',
    from: 'threadId: turn.sessionId',
    to: "threadId: 'wrong-thread'",
  },
  {
    name: 'cancel',
    file: 'task-manager.ts',
    test: 'test/task-manager.test.ts',
    from: /queue: \[\],(\s+cancellationVersion:)/u,
    to: 'queue: latest.queue,$1',
  },
  {
    name: 'delivery',
    file: 'delivery.ts',
    test: 'test/delivery.test.ts',
    from: "? event.payload.text : ''",
    to: "? '未记录内容' + event.payload.text : ''",
  },
  {
    name: 'recovery',
    file: 'task-lifecycle.ts',
    test: 'test/task-queue.test.ts',
    from: "status: 'interrupted',",
    to: "status: 'completed',",
  },
];
const results = [];
const reports = await mkdtemp(path.join(os.tmpdir(), 'topos-external-mutations-'));
print(`详细报告保存在：${reports}`);
for (const mutation of cases) {
  const file = path.join(packageRoot, 'src', mutation.file);
  const bytes = await readFile(file);
  const source = bytes.toString('utf8');
  const changed = source.replace(mutation.from, mutation.to);
  if (changed === source) {
    throw new Error(`变异目标未匹配：${mutation.name}`);
  }
  const backup = path.join(assets, 'mutation-active.backup');
  await writeFile(backup, bytes);
  await writeFile(
    path.join(assets, 'mutation-active.json'),
    JSON.stringify({ file, hash: hash(bytes) }),
  );
  let code;
  let runError;
  let restored = false;
  const report = path.join(reports, `mutation-${mutation.name}.json`);
  try {
    await writeFile(file, changed);
    code = await new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [vitest, 'run', mutation.test, '--reporter=json', `--outputFile=${report}`],
        { cwd: packageRoot, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
      );
      child.stderr.on('data', () => undefined);
      child.on('error', reject);
      child.on('close', resolve);
    });
  } catch (error) {
    runError = error;
  } finally {
    await writeFile(file, bytes);
    restored = hash(await readFile(file)) === hash(bytes);
    if (restored) {
      await unlink(backup);
      await unlink(path.join(assets, 'mutation-active.json'));
    }
  }
  if (!restored) {
    throw new Error(`逐字节还原失败：${file}`, { cause: runError });
  }
  if (runError !== undefined) {
    throw runError;
  }
  const result = JSON.parse(await readFile(report, 'utf8'));
  const evidence = {
    name: mutation.name,
    code,
    failedTests: result.numFailedTests,
    restored: true,
    sha256: hash(bytes),
  };
  results.push(evidence);
  print(JSON.stringify(evidence));
  if (code === 0 || result.numFailedTests < 1) {
    throw new Error(`变异未被检出：${mutation.name}`);
  }
}
await writeFile(path.join(assets, 'mutation-results.json'), JSON.stringify(results, null, 2));
