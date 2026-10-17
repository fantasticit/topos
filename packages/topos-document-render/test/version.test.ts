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
  it('门槛是 TDF 仍在维护的最老主线（26.2）：26.2 及以上可用，25.8 与发行版自带的 7.x 不可用', () => {
    expect(meetsMinimumVersion({ major: 26, minor: 2, text: '26.2' })).toBe(true);
    expect(meetsMinimumVersion({ major: 26, minor: 8, text: '26.8' })).toBe(true);
    expect(meetsMinimumVersion({ major: 25, minor: 8, text: '25.8' })).toBe(false);
    expect(meetsMinimumVersion({ major: 7, minor: 6, text: '7.6' })).toBe(false);
  });
});
