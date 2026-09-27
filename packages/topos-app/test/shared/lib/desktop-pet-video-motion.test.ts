import { describe, expect, it } from 'vitest';

import { desktopPetVideoProfileOf } from '@/shared/lib/desktop-pet-motion.js';

const IDS = [
  'idle',
  'run-right',
  'run-left',
  'wave',
  'jump',
  'failed',
  'waiting',
  'working',
  'review',
] as const;

const profile = {
  schemaVersion: 1,
  renderer: 'topos-video-v1',
  actions: IDS.map((id, row) => ({
    id,
    row,
    src: `/motion/${id}.webm`,
    poster: `/motion/${id}.webp`,
  })),
} as const;

describe('桌宠透明视频动作清单', () => {
  it('只接受顺序完整的九种标准动作', () => {
    expect(desktopPetVideoProfileOf(profile)).toEqual(profile);
    expect(desktopPetVideoProfileOf({ ...profile, actions: profile.actions.slice(0, 8) })).toBe(
      undefined,
    );
    expect(
      desktopPetVideoProfileOf({
        ...profile,
        actions: profile.actions.map((action, row) =>
          row === 1 ? { ...action, id: 'waiting' } : action,
        ),
      }),
    ).toBeUndefined();
  });

  it('拒绝缺失视频或海报的动作', () => {
    for (const field of ['src', 'poster'] as const) {
      expect(
        desktopPetVideoProfileOf({
          ...profile,
          actions: profile.actions.map((action, row) =>
            row === 3 ? { ...action, [field]: '' } : action,
          ),
        }),
      ).toBeUndefined();
    }
  });
});
