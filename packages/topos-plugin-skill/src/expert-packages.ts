import type { LoadedExpertPackage } from '@topos/core';

import { dormantSkillNames, type NamespacedSkillContribution } from './namespace.js';
import { expertSkillDirsOf } from './expert-package.js';
import { createDeclaredSkillSource } from './source.js';

/** 已装专家包转换成带提供方命名空间的技能贡献。 */
export function expertSkillContributionsOf(
  packages: readonly LoadedExpertPackage[],
): readonly NamespacedSkillContribution[] {
  return Object.freeze(
    packages.flatMap((one) => {
      const directories = expertSkillDirsOf(one.manifest);
      return directories.length === 0
        ? []
        : [
            {
              namespace: one.manifest.id,
              source: createDeclaredSkillSource({ root: one.root, dirs: directories }),
            },
          ];
    }),
  );
}

/** 已安装但没有进入当前会话作用域的专家自带技能。 */
export async function dormantExpertSkills(packages: readonly LoadedExpertPackage[]) {
  const names = await dormantSkillNames(expertSkillContributionsOf(packages));
  return { count: names.length, names };
}
