import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const assets = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(assets, '../../../..');
const reports = await mkdtemp(path.join(os.tmpdir(), 'topos-feedback-mutations-'));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const cases = [
  {
    name: 'atomic-retry',
    storage: true,
    package: 'topos-core',
    file: 'store/local/atomic-write.ts',
    test: 'test/store/local/atomic-write.test.ts',
    from: 'await renameWithRetry(temporary, file);',
    to: 'await rename(temporary, file);',
  },
  {
    name: 'stable-binding',
    storage: true,
    package: 'topos-plugin-external-agent',
    file: 'session-binding.ts',
    test: 'test/session-binding.test.ts',
    from: 'if (existing === undefined || existing.taskId !== binding.taskId)',
    to: 'if (true)',
  },
  {
    name: 'unattended-boundary',
    package: 'topos-host',
    file: 'external-conversation-input.ts',
    test: 'test/external-conversation.test.ts',
    from: 'if (input.preapproval !== undefined)',
    to: 'if (false)',
  },
  {
    name: 'terminal-delivery',
    package: 'topos-plugin-external-agent',
    runPackage: 'topos-host',
    file: 'task-execution.ts',
    test: 'test/external-recovery.test.ts',
    from: 'options.notify(current, terminal);',
    to: '',
  },
  {
    name: 'index-recovery',
    package: 'topos-plugin-external-agent',
    file: 'task-repository.ts',
    test: 'test/task-repository.test.ts',
    from: '(this.options.repairWork ?? this.options.work)(restored)',
    to: 'this.options.work(restored)',
  },
  {
    name: 'concurrent-settlement',
    package: 'topos-plugin-external-agent',
    file: 'task-work.ts',
    test: 'test/task-work.test.ts',
    from: /return withWorkLock\(`child:\$\{instruction.workId\}`, \(\) =>\s*settleWorkInstruction\(work, instruction, status, resultLocator\),?\s*\);/u,
    to: 'return settleWorkInstruction(work, instruction, status, resultLocator);',
  },
  {
    name: 'readable-provider-error',
    package: 'topos-plugin-external-agent',
    file: 'providers/codex-events.ts',
    test: 'test/providers/codex-errors.test.ts',
    from: 'providerErrorText(params.error ?? params)',
    to: 'JSON.stringify(params.error ?? params)',
  },
];
const results = [];
const storageOnly = process.argv.includes('--storage');
for (const item of cases.filter((entry) => !storageOnly || entry.storage === true)) {
  const file = path.join(root, 'packages', item.package, 'src', item.file);
  const original = await readFile(file);
  const changed = original.toString().replace(item.from, item.to);
  if (changed === original.toString()) {
    throw new Error(`未匹配变异目标：${item.name}`);
  }
  const report = path.join(reports, `${item.name}.json`);
  await writeFile(path.join(reports, `${item.name}.backup`), original);
  let code;
  try {
    await writeFile(file, changed);
    code = await new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          'node_modules/vitest/vitest.mjs',
          'run',
          item.test,
          '--reporter=json',
          `--outputFile=${report}`,
        ],
        {
          cwd: path.join(root, 'packages', item.runPackage ?? item.package),
          windowsHide: true,
          stdio: 'ignore',
        },
      );
      child.on('error', reject);
      child.on('close', resolve);
    });
  } finally {
    await writeFile(file, original);
  }
  const restored = hash(await readFile(file)) === hash(original);
  const outcome = JSON.parse(await readFile(report, 'utf8'));
  const result = {
    name: item.name,
    code,
    failedTests: outcome.numFailedTests,
    restored,
    sha256: hash(original),
  };
  results.push(result);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (!restored || code === 0 || outcome.numFailedTests < 1) {
    throw new Error(`变异验证失败：${item.name}`);
  }
}
await writeFile(
  path.join(
    assets,
    storageOnly ? 'mutation-feedback-v5-storage-results.json' : 'mutation-feedback-v5-results.json',
  ),
  JSON.stringify(results, null, 2),
);
