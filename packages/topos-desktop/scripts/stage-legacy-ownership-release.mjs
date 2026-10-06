import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const LEGACY_OWNERSHIP_RELEASE_FILES = Object.freeze([
  'legacy-ownership-trust-keys.json',
  'legacy-ownership-catalog.json',
  'legacy-ownership-catalog.sig.json',
]);

export function catalogRequiresLegacyOwnershipRelease(catalog) {
  return (
    Array.isArray(catalog?.entries) &&
    catalog.entries.some((entry) => entry?.manifest?.compat !== undefined)
  );
}

async function readReleaseAssets(source) {
  return Promise.all(
    LEGACY_OWNERSHIP_RELEASE_FILES.map(async (name) => {
      try {
        return [name, await readFile(path.join(source, name))];
      } catch (error) {
        if (error?.code === 'ENOENT') {
          throw new Error(`历史所有权发行资产缺失：${name}。`, { cause: error });
        }
        throw error;
      }
    }),
  );
}

/** 发布流程只搬运离线签名结果；私钥与签名动作永不进入应用构建进程。 */
export async function stageLegacyOwnershipReleaseAssets(source, target) {
  const assets = await readReleaseAssets(source);
  const parent = path.dirname(target);
  await mkdir(parent, { recursive: true });
  const temporary = await mkdtemp(path.join(parent, '.legacy-ownership-'));
  try {
    await Promise.all(assets.map(([name, bytes]) => writeFile(path.join(temporary, name), bytes)));
    await rm(target, { recursive: true, force: true });
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }
  return target;
}

/** 只有发行 catalog 真正携带 compat capsule 时，才允许建立平台信任根。 */
export async function stageCatalogLegacyOwnershipRelease(catalog, source, target) {
  if (!catalogRequiresLegacyOwnershipRelease(catalog)) {
    return undefined;
  }
  if (typeof source !== 'string' || source.trim() === '') {
    throw new Error(
      '发行 catalog 含历史兼容 capsule，必须通过 TOPOS_LEGACY_OWNERSHIP_RELEASE 注入离线签名资产目录。',
    );
  }
  return stageLegacyOwnershipReleaseAssets(source, target);
}
