import { existsSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { meetingArchive, meetingRelease } from '@/release.js';

describe('随插件分发的会议组件', () => {
  it('当前平台归档存在，且二进制名称与清单一致', () => {
    expect(existsSync(meetingArchive())).toBe(true);
    expect(meetingRelease().binary).toMatch(/^tmeet-/u);
  });
});
