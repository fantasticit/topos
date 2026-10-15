import { describe, expect, it } from 'vitest';

import { sessionPresentationOf } from '@/platform/host/contracts/session-presentation.js';

describe('会话展示字段的白名单解析', () => {
  it('hidden 只认 true、reusable 只认 false（U20），别的取值不进界面状态', () => {
    expect(sessionPresentationOf({ hidden: true, reusable: false })).toEqual({
      hidden: true,
      reusable: false,
    });
    expect(sessionPresentationOf({ hidden: false, reusable: true })).toBeUndefined();
    expect(sessionPresentationOf({ hidden: 'yes', reusable: 0, pinned: true })).toEqual({
      pinned: true,
    });
  });
});
