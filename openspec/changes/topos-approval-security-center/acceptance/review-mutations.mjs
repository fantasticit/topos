/** 仅在临时源码副本中变异；不修改正在验收或由用户运行的代码。 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  cp,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { repo } from './services.mjs';

const root = await mkdtemp(path.join(tmpdir(), 'topos-review-mutations-'));
await mkdir(path.join(root, 'packages'));
for (const file of ['package.json']) {
  await copyFile(path.join(repo, file), path.join(root, file));
}
await symlink(path.join(repo, 'node_modules'), path.join(root, 'node_modules'), 'junction');
for (const entry of await readdir(path.join(repo, 'packages'), { withFileTypes: true })) {
  if (!entry.isDirectory()) {
    continue;
  }
  const source = path.join(repo, 'packages', entry.name);
  const destination = path.join(root, 'packages', entry.name);
  if (['topos-core', 'topos-host'].includes(entry.name)) {
    await cp(source, destination, {
      recursive: true,
      filter: (file) => !['node_modules', 'dist', 'coverage'].includes(path.basename(file)),
    });
    await symlink(
      path.join(source, 'node_modules'),
      path.join(destination, 'node_modules'),
      'junction',
    );
  } else {
    await symlink(source, destination, 'junction');
  }
}
const require = createRequire(path.join(repo, 'packages/topos-core/package.json'));
const vitest = path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const rows = [];
async function test(pkg, tests, name) {
  const report = path.join(root, `${name}.json`);
  const log = [];
  const child = spawn(
    process.execPath,
    [vitest, 'run', ...tests, '--reporter=json', `--outputFile=${report}`],
    { cwd: path.join(root, 'packages', pkg), windowsHide: true },
  );
  child.stdout.on('data', (data) => log.push(data));
  child.stderr.on('data', (data) => log.push(data));
  const code = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  await writeFile(path.join(root, `${name}.log`), Buffer.concat(log));
  const result = JSON.parse(await readFile(report, 'utf8'));
  return { code, failed: result.numFailedTests, passed: result.numPassedTests };
}
const cases = [
  {
    id: 'search-deny',
    pkg: 'topos-core',
    file: 'src/security/approval-policy.ts',
    from: 'input.searchesDescendants === true',
    to: 'input.searchesDescendants === false',
    tests: ['test/loop/pipeline-search-deny.test.ts'],
  },
  {
    id: 'path-boundary',
    pkg: 'topos-core',
    file: 'src/security/approval-policy.ts',
    from: "path.startsWith(root.endsWith('/') ? root : `${root}/`)",
    to: 'path.startsWith(root)',
    tests: ['test/security/search-deny-policy.test.ts'],
  },
  {
    id: 'audit-before-publication',
    pkg: 'topos-core',
    file: 'src/security/approval-authorization.ts',
    from: 'await audit.resolved(outcome);',
    to: 'await selection?.publish?.();\n      await audit.resolved(outcome);',
    tests: ['test/security/approval-publication.test.ts'],
  },
  {
    id: 'frozen-path',
    pkg: 'topos-host',
    file: 'src/host-security.ts',
    from: 'frozen && JSON.stringify(normalizedRule.matcher)',
    to: '!frozen && JSON.stringify(normalizedRule.matcher)',
    tests: ['test/approval-publication.test.ts'],
  },
];
for (const item of cases) {
  const target = path.join(root, 'packages', item.pkg, item.file);
  const original = await readFile(target);
  const source = original.toString('utf8');
  assert.equal(source.split(item.from).length, 2, `${item.id} 必须只命中一处`);
  assert.equal((await test(item.pkg, item.tests, `${item.id}-baseline`)).code, 0);
  let result;
  try {
    await writeFile(target, source.replace(item.from, item.to));
    result = await test(item.pkg, item.tests, item.id);
    assert.notEqual(result.code, 0);
    assert.ok(result.failed > 0, '必须失败于行为断言而非仅加载失败');
  } finally {
    await writeFile(target, original);
    assert.equal(hash(await readFile(target)), hash(original));
    assert.equal(
      hash(await readFile(path.join(repo, 'packages', item.pkg, item.file))),
      hash(original),
    );
  }
  const restored = await test(item.pkg, item.tests, `${item.id}-restored`);
  assert.equal(restored.code, 0);
  rows.push({
    id: item.id,
    ...result,
    restoredPassed: restored.passed,
    restoredHash: hash(original),
  });
  process.stdout.write(`${JSON.stringify(rows.at(-1))}\n`);
}
await writeFile(path.join(root, 'summary.json'), JSON.stringify({ root, rows }, null, 2));
process.stdout.write(`变异证据：${root}\n`);
