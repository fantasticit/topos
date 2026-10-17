/**
 * 用例用的专家包来源：**随仓预制那一批 + 用例自己种的包**，经 `HostOptions.expertPackages` 注入。
 *
 * `<home>/plugins/` 已不参与任何发现（design §23.2），召唤目录、头像与派生运行专家清单的
 * 用例要一个非预制的包，只能从这里进。预制那一批照收，于是 `ui-designer` 一类既有断言不变。
 */
import {
  collectExpertPackages,
  type CollectExpertPackagesOptions,
  type ExpertPackageCollection,
} from '@topos/core';
import { builtinExpertPackages } from '@topos/experts';

import { EXPERT_PACKAGE_DEFAULTS } from '@/expert-package-defaults.js';
import type { HostOptions } from '@/host-options.js';

export interface PlantedPackage {
  readonly id: string;
  readonly root: string;
}

/**
 * `planted` 在宿主第一次问专家包时才求值：那时 `seed` 已经把包种好了。
 * `transformManifest` 给用例自己种的那批（例如经插件贡献的清单迁移），预制那批不过它。
 */
export function builtinPlus(
  planted: () => readonly PlantedPackage[],
  transformManifest?: CollectExpertPackagesOptions['transformManifest'],
): NonNullable<HostOptions['expertPackages']> {
  return async (): Promise<ExpertPackageCollection> => {
    const [builtin, extra] = await Promise.all([
      builtinExpertPackages(EXPERT_PACKAGE_DEFAULTS),
      collectExpertPackages({
        packages: planted(),
        defaults: EXPERT_PACKAGE_DEFAULTS,
        transformManifest,
      }),
    ]);
    return {
      packages: [...builtin.packages, ...extra.packages],
      expertSources: [...builtin.expertSources, ...extra.expertSources],
      rejected: [...builtin.rejected, ...extra.rejected],
    };
  };
}
