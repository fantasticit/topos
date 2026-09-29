import { describe, expect, it } from 'vitest';

import { releaseManifestProblem } from '@/tool';

describe('桌面宠物发布清单', () => {
  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])('拒绝遗留版本字段 %s', (field) => {
    expect(
      releaseManifestProblem({
        petId: 'cloud-fox',
        renderer: 'topos-webgl',
        files: {},
        [field]: 2,
      }),
    ).toContain('没有格式版本');
  });
});
