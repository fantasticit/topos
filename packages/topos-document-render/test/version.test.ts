import { describe, expect, it } from 'vitest';

import { meetsMinimumVersion, parseSofficeVersion } from '@/version.js';

describe('parseSofficeVersion', () => {
  it('新旧两种版本号都解析得出', () => {
    expect(parseSofficeVersion('LibreOffice 24.8.4.2 bcf2f6d4e5\n')).toEqual({
      major: 24,
      minor: 8,
      text: '24.8.4.2',
    });
    expect(parseSofficeVersion('LibreOffice 7.6.4.1 e19e193f88')).toEqual({
      major: 7,
      minor: 6,
      text: '7.6.4.1',
    });
  });

  it('认不出时答 undefined，不猜', () => {
    expect(parseSofficeVersion('')).toBeUndefined();
    expect(parseSofficeVersion('soffice: command not found')).toBeUndefined();
  });
});

describe('meetsMinimumVersion', () => {
  it('7.0 及以上可用，6.x 不可用', () => {
    expect(meetsMinimumVersion({ major: 7, minor: 0, text: '7.0' })).toBe(true);
    expect(meetsMinimumVersion({ major: 24, minor: 2, text: '24.2' })).toBe(true);
    expect(meetsMinimumVersion({ major: 6, minor: 4, text: '6.4' })).toBe(false);
  });
});
