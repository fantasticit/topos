import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const assets = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(assets, '../../../..');
const plugin = 'topos-plugin-external-agent';
const reports = await mkdtemp(path.join(os.tmpdir(), 'topos-context-mutations-'));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const cases = [
  {
    name: 'host-context-wiring',
    file: 'service.ts',
    package: 'topos-host',
    test: 'test/external-conversation.test.ts',
    from: /return conversationPrompt\([\s\S]*?\n\s*\);/u,
    to: 'return text;',
  },
  {
    name: 'queued-input-isolation',
    file: 'conversation-context.ts',
    package: plugin,
    test: 'test/conversation-context.test.ts',
    from: "event.type === 'user.message' && !/^\\s*@agent\\{/u.test(event.text)",
    to: "event.type === 'user.message'",
  },
  {
    name: 'persist-before-terminal',
    file: 'task-execution.ts',
    package: plugin,
    test: 'test/conversation-context-execution.test.ts',
    from: 'await options.resultReady?.(task);',
    to: "options.notify(task, { kind: 'terminal', status: result.status });\n  await options.resultReady?.(task);",
  },
];
const results = [];
for (const item of cases) {
  const file = path.join(root, 'packages', plugin, 'src', item.file);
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
        { cwd: path.join(root, 'packages', item.package), windowsHide: true, stdio: 'ignore' },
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
  path.join(assets, 'mutation-context-v6-results.json'),
  JSON.stringify(results, null, 2),
);
