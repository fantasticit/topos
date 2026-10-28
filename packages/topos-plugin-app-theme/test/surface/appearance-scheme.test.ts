import { describe, expect, it } from 'vitest';

import { resolvedSchemeOf } from '@/surface/model.js';

describe('外观设置页的有效配色', () => {
  it('跟随系统时实时采用系统明暗，不沿用旧快照', () => {
    expect(resolvedSchemeOf({ scheme: 'dark', schemePreference: 'system' }, 'light')).toBe('light');
    expect(resolvedSchemeOf({ scheme: 'light', schemePreference: 'system' }, 'dark')).toBe('dark');
  });

  it('手动偏好始终优先于旧快照与系统明暗', () => {
    expect(resolvedSchemeOf({ scheme: 'dark', schemePreference: 'light' }, 'dark')).toBe('light');
    expect(resolvedSchemeOf({ scheme: 'light', schemePreference: 'dark' }, 'light')).toBe('dark');
  });
});
