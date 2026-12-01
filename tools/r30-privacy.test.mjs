import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
async function files(dir) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const name = path.join(dir, entry.name);
    if (entry.name === 'node_modules') {
      continue;
    }
    if (entry.isDirectory()) {
      found.push(...(await files(name)));
    } else if (entry.isFile()) {
      found.push(name);
    }
  }
  return found;
}
test('设计与工具文本不记录本机主目录及其用户名', async () => {
  const home = os.homedir();
  const user = path.basename(home);
  const offenders = [];
  for (const name of [
    ...(await files(path.join(root, 'openspec'))),
    ...(await files(path.join(root, 'tools'))),
  ]) {
    const buffer = await readFile(name);
    if (buffer.includes(0) || buffer.length > 4 * 1024 * 1024) {
      continue;
    }
    const text = buffer.toString('utf8');
    if (text.includes(home) || (user.length >= 4 && text.includes(user))) {
      offenders.push(path.relative(root, name));
    }
  }
  assert.deepEqual(offenders, []);
});
test('产品裁决、行为规格与事前图稿均存在，图稿引用可从设计记录定位', async () => {
  const base = path.join(root, 'openspec/changes/meyli-product-definition');
  const design = await readFile(path.join(base, 'design.md'), 'utf8');
  for (const name of [
    'proposal.md',
    'specs/product-direction/spec.md',
    'slices/r30-diagnosis.md',
  ]) {
    assert.ok((await readFile(path.join(base, name))).length > 0);
  }
  const assets = [...design.matchAll(/!\[[^\]]*\]\((assets\/[^)]+\.png)\)/gu)].map(
    (match) => match[1],
  );
  assert.ok(assets.length >= 6);
  for (const name of assets) {
    assert.equal((await readFile(path.join(base, name))).subarray(1, 4).toString(), 'PNG');
  }
});
