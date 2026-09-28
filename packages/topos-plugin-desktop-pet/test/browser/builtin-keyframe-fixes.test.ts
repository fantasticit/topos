import { describe, expect, it } from 'vitest';

import { BUILT_IN_ANIMATED_PETS } from '@/browser/catalog.js';
import { BUILTIN_KEYFRAME_FIXES } from '@/browser/builtin-keyframe-fixes.js';

describe('内置宠物关键帧修正表', () => {
  it('覆盖每一只内置宠物，且不会把一整行剔空', () => {
    for (const pet of BUILT_IN_ANIMATED_PETS) {
      const fixes = BUILTIN_KEYFRAME_FIXES[pet.id];
      expect(fixes, pet.id).toBeDefined();
      for (const [clip, frames] of Object.entries(fixes?.drop ?? {})) {
        const action = pet.motion.actions.find((one) => one.id === clip);
        expect(frames.length, `${pet.id} ${clip}`).toBeLessThan(action?.keyFrameCount ?? 0);
      }
    }
  });
});
