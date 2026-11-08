import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadLocalPluginCandidates } from '@/local-plugin-loader.js';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'topos-local-discovery-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function manifestText(
  id: string,
  key: string,
  environmentKey?: string,
  modelSlot?: string,
): string {
  return JSON.stringify({
    name: id,
    version: '1.0.0',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'plugin.mjs' },
      capability: {
        key,
        environmentKey,
        title: '本地扩展',
        description: '验证目录发现。',
        defaultEnabled: true,
        dependencies: [],
        modelSlots:
          modelSlot === undefined
            ? []
            : [
                {
                  key: modelSlot,
                  title: '模型槽夹具',
                  requirements: { anyOf: [{ purpose: 'chat' }] },
                },
              ],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: [],
        surfaces: [],
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
      },
    },
  });
}

async function writePackage(dir: string, manifest: string): Promise<string> {
  const packageRoot = path.join(root, dir);
  await mkdir(packageRoot, { recursive: true });
  await writeFile(path.join(packageRoot, 'package.json'), manifest);
  await writeFile(path.join(packageRoot, 'plugin.mjs'), 'export function activate() {}');
  return packageRoot;
}

describe('本地插件发现', () => {
  it('拒绝重复身份、坏包和包内符号链接，只装配其余第一层包', async () => {
    const reserved = parseToposPluginManifest(
      manifestText('@fixture/reserved', 'reserved', 'FIXTURE_RESERVED', 'fixture-slot'),
    );
    const good = await writePackage('good', manifestText('@fixture/good', 'good'));
    const linked = await writePackage('linked', manifestText('@fixture/linked', 'linked'));
    await symlink(path.join(good, 'plugin.mjs'), path.join(linked, 'foreign.mjs'), 'file');
    await Promise.all([
      writePackage('same-id', manifestText(reserved.id, 'same-id')),
      writePackage('same-key', manifestText('@fixture/same-key', 'reserved')),
      writePackage(
        'same-slot',
        manifestText('@fixture/same-slot', 'same-slot', undefined, 'fixture-slot'),
      ),
      writePackage('same-env', manifestText('@fixture/same-env', 'same-env', 'FIXTURE_RESERVED')),
      writePackage('duplicate-a', manifestText('@fixture/duplicate', 'duplicate-a')),
      writePackage('duplicate-b', manifestText('@fixture/duplicate', 'duplicate-b')),
      writePackage('invalid', '{'),
      writePackage('.hidden', manifestText('@fixture/hidden', 'hidden')),
      writePackage('good/nested', manifestText('@fixture/nested', 'nested')),
    ]);

    const loaded = await loadLocalPluginCandidates(root, [reserved]);

    expect(loaded.candidates.map((one) => one.manifest.id)).toEqual(['@fixture/good']);
    expect(loaded.rejected.map((one) => path.basename(one.packageRoot))).toEqual([
      'duplicate-a',
      'duplicate-b',
      'invalid',
      'linked',
      'same-env',
      'same-id',
      'same-key',
      'same-slot',
    ]);
  });

  it('拒绝载入发现后发生变化的包', async () => {
    const packageRoot = await writePackage('candidate', manifestText('@fixture/local', 'local'));
    const { candidates } = await loadLocalPluginCandidates(root, []);
    expect(candidates).toHaveLength(1);
    await writeFile(
      path.join(packageRoot, 'plugin.mjs'),
      'export function activate() { return 1; }',
    );

    await expect(candidates[0]?.load()).rejects.toThrow();
  });
  it.each(['候选包', '发现根'])('拒绝载入发现后被替换成符号链接的%s', async (kind) => {
    const packageRoot = await writePackage('candidate', manifestText('@fixture/local', 'local'));
    const { candidates } = await loadLocalPluginCandidates(root, []);
    expect(candidates).toHaveLength(1);
    const replaced = kind === '候选包' ? packageRoot : root;
    const moved = `${replaced}-moved`;
    await rename(replaced, moved);
    try {
      await symlink(moved, replaced, 'dir');
      await expect(candidates[0]?.load()).rejects.toThrow();
    } finally {
      await rm(replaced, { force: true });
      await rename(moved, replaced);
    }
  });
});
