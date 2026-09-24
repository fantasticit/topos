import { describe, expect, it } from 'vitest';

import {
  DEFAULT_DESKTOP_PET,
  DESKTOP_PETS,
  DESKTOP_PET_V1,
} from '@/features/conversation/model/desktop-pet-catalog.js';

describe('桌宠版本目录', () => {
  it('保留当前桌宠为第一版和默认版本', () => {
    expect(DEFAULT_DESKTOP_PET).toBe(DESKTOP_PET_V1);
    expect(DESKTOP_PETS).toEqual([DESKTOP_PET_V1]);
    expect(DESKTOP_PET_V1.id).toBe('xiaoda-v1');
    expect(DESKTOP_PET_V1.version).toBe(1);
  });

  it('V1 继续使用原有站姿、坐姿和六帧运行素材', () => {
    expect(DESKTOP_PET_V1.assets.idle).toContain('xiaoda-pet.png');
    expect(DESKTOP_PET_V1.assets.sitting).toContain('xiaoda-pet-sitting.png');
    expect(DESKTOP_PET_V1.assets.working).toHaveLength(6);
    expect(DESKTOP_PET_V1.assets.working[0]).toContain('xiaoda-pet-working-01.png');
    expect(DESKTOP_PET_V1.assets.working[5]).toContain('xiaoda-pet-working-06.png');
  });
});
