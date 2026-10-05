import { describe, expect, it } from 'vitest';

import {
  DESKTOP_PET_CONFIG_KEY,
  desktopPetRunContribution,
  desktopPetToolExtension,
} from '@/runtime.js';

describe('桌面宠物运行贡献', () => {
  it('从通用工作区上下文物化自己的用户数据根并据此提供安装工具', async () => {
    const materialized = await desktopPetRunContribution.materialize({
      workspace: { process: { home: '/var/topos' } },
      expertPackages: [],
      model: {},
      policy: {},
    } as never);

    expect(materialized.extensions).toEqual({
      [DESKTOP_PET_CONFIG_KEY]: { home: '/var/topos' },
    });
    expect(
      desktopPetToolExtension()({
        config: { extensions: materialized.extensions },
      } as never).map((tool) => tool.name),
    ).toEqual(['desktop_pet_install']);
  });
});
