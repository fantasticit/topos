import { describe, expect, it } from 'vitest';

import { PRIMARY_NAV, PRIMARY_NAV_ORDER } from '@/app/routing/nav.js';

describe('平台自有一级入口的位置', () => {
  it('每个平台一级入口都有 order，且是非负整数', () => {
    for (const id of PRIMARY_NAV) {
      expect(Number.isSafeInteger(PRIMARY_NAV_ORDER[id])).toBe(true);
      expect(PRIMARY_NAV_ORDER[id]).toBeGreaterThanOrEqual(0);
    }
  });
});
