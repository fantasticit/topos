import type { LoadedExpertPackage, PluginControlContext } from '@topos/core';
import { createDeclaredSkillSource } from './source.js';
import { dormantSkillNames, type NamespacedSkillContribution } from './namespace.js';

type PackageSkills = Pick<LoadedExpertPackage, 'root'> & {
  readonly manifest: Pick<LoadedExpertPackage['manifest'], 'id' | 'skillDirs'>;
};

/** 已加载资产的声明转为来源；未声明的目录不会进入技能列表。 */
export function expertSkillContributionsOf(
  packages: readonly PackageSkills[],
): readonly NamespacedSkillContribution[] {
  return Object.freeze(
    packages
      .filter((one) => one.manifest.skillDirs.length > 0)
      .map((one) => ({
        namespace: one.manifest.id,
        source: createDeclaredSkillSource({ root: one.root, dirs: one.manifest.skillDirs }),
      })),
  );
}

export async function dormantExpertSkills(
  context: PluginControlContext,
): Promise<{ readonly count: number; readonly names: readonly string[] }> {
  const raw = context.adapters.host;
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('assets' in raw) ||
    typeof raw.assets !== 'function'
  ) {
    throw new Error('当前宿主未提供专家资产目录。');
  }
  const facts = raw as { assets(): Promise<{ readonly packages: readonly LoadedExpertPackage[] }> };
  const names = await dormantSkillNames(
    expertSkillContributionsOf((await facts.assets()).packages),
  );
  return { count: names.length, names };
}
