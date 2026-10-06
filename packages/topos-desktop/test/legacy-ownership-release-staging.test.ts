import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  LEGACY_OWNERSHIP_RELEASE_FILES,
  stageCatalogLegacyOwnershipRelease,
  stageLegacyOwnershipReleaseAssets,
} from '../scripts/stage-legacy-ownership-release.mjs';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((entry) => rm(entry, { recursive: true, force: true })),
  );
});

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'topos-ownership-release-'));
  directories.push(directory);
  return directory;
}

async function releaseFixture(root: string): Promise<Record<string, string>> {
  const contents = Object.fromEntries(
    LEGACY_OWNERSHIP_RELEASE_FILES.map((name, index) => [name, `asset-${String(index)}\n`]),
  );
  await mkdir(root, { recursive: true });
  await Promise.all(
    Object.entries(contents).map(([name, content]) => writeFile(path.join(root, name), content)),
  );
  return contents;
}

describe('历史所有权发行资产 staging', () => {
  it('只把显式注入的离线签名三件套原字节发布到 catalog compat 根', async () => {
    const root = await temporaryDirectory();
    const source = path.join(root, 'signed');
    const target = path.join(root, 'catalog', 'compat');
    const contents = await releaseFixture(source);

    await stageLegacyOwnershipReleaseAssets(source, target);

    await expect(
      Promise.all(
        LEGACY_OWNERSHIP_RELEASE_FILES.map(async (name) => [
          name,
          await readFile(path.join(target, name), 'utf8'),
        ]),
      ),
    ).resolves.toEqual(Object.entries(contents));
  });

  it('任一资产缺失时不发布半套目录', async () => {
    const root = await temporaryDirectory();
    const source = path.join(root, 'signed');
    const target = path.join(root, 'catalog', 'compat');
    await releaseFixture(source);
    await rm(path.join(source, LEGACY_OWNERSHIP_RELEASE_FILES[1]!));

    await expect(stageLegacyOwnershipReleaseAssets(source, target)).rejects.toThrow(
      /历史所有权发行资产缺失/u,
    );
    await expect(
      readFile(path.join(target, LEGACY_OWNERSHIP_RELEASE_FILES[0]!)),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('catalog 声明 compat 时强制要求离线签名输入；无 compat 时不造空信任根', async () => {
    const root = await temporaryDirectory();
    const target = path.join(root, 'catalog', 'compat');

    await expect(
      stageCatalogLegacyOwnershipRelease(
        { entries: [{ manifest: { compat: {} } }] },
        undefined,
        target,
      ),
    ).rejects.toThrow(/TOPOS_LEGACY_OWNERSHIP_RELEASE/u);
    await expect(
      stageCatalogLegacyOwnershipRelease({ entries: [{ manifest: {} }] }, undefined, target),
    ).resolves.toBeUndefined();
    await expect(
      readFile(path.join(target, LEGACY_OWNERSHIP_RELEASE_FILES[0]!)),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
