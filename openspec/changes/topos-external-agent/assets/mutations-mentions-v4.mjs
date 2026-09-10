import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const assets = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(assets, '../../../..');
const reports = await mkdtemp(path.join(os.tmpdir(), 'topos-mentions-mutations-'));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const mutations = [
  {
    name: 'composer-scope',
    package: 'topos-app',
    file: 'features/conversation/ui/composer/ComposerDock.tsx',
    test: 'test/features/conversation/ui/composer/composer-scope.test.tsx',
    from: "previous.workspaceId !== '' &&",
    to: '',
  },
  {
    name: 'provider-session-isolation',
    package: 'topos-plugin-external-agent',
    file: 'conversation.ts',
    test: 'test/conversation.test.ts',
    from: 'profileKey(item.profile) === profileKey(profile)',
    to: 'true',
  },
  {
    name: 'cancel-process-exit',
    package: 'topos-host',
    file: 'external-conversation.ts',
    test: 'test/external-conversation.test.ts',
    from: 'current.stopping !== undefined && !current.stopFinished',
    to: 'false',
  },
  {
    name: 'queued-file-snapshot',
    package: 'topos-host',
    file: 'external-conversation.ts',
    test: 'test/external-conversation.test.ts',
    from: 'externalInputSnapshot: prepared.snapshot,',
    to: '',
  },
  {
    name: 'cli-recorded-reply',
    package: 'topos-cli',
    file: 'commands/replay.ts',
    test: 'test/commands/replay.test.ts',
    from: 'projectExtension: projectConversationTextReplay',
    to: 'projectExtension: undefined',
  },
];
const results = [];
const selected = mutations.filter(
  (item) => process.argv[2] === undefined || item.name === process.argv[2],
);
if (selected.length === 0) {
  throw new Error('未找到指定的变异项');
}
for (const item of selected) {
  const cwd = path.join(root, 'packages', item.package);
  const file = path.join(cwd, 'src', item.file);
  const original = await readFile(file);
  const changed = original.toString().replace(item.from, item.to);
  if (changed === original.toString()) {
    throw new Error(`未匹配变异目标：${item.name}`);
  }
  await writeFile(path.join(reports, `${item.name}.backup`), original);
  const report = path.join(reports, `${item.name}.json`);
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
        { cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] },
      );
      child.on('error', reject);
      child.on('close', resolve);
    });
  } finally {
    await writeFile(file, original);
  }
  if (hash(await readFile(file)) !== hash(original)) {
    throw new Error(`还原失败：${file}`);
  }
  const outcome = JSON.parse(await readFile(report, 'utf8'));
  const result = {
    name: item.name,
    code,
    failedTests: outcome.numFailedTests,
    restored: true,
    sha256: hash(original),
  };
  results.push(result);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (code === 0 || outcome.numFailedTests < 1) {
    throw new Error(`变异未被检出：${item.name}`);
  }
}
await writeFile(
  path.join(
    assets,
    selected.length === mutations.length
      ? 'mutation-mentions-v4-results.json'
      : `mutation-${selected[0].name}-results.json`,
  ),
  JSON.stringify(results, null, 2),
);
