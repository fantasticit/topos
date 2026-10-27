import { describe, expect, it } from 'vitest';
import { migrate } from '@/migrate.js';

const source = (ids: unknown) => ({
  sources: { 'legacy-calendar-enablement': { '/ids': ids } },
});

describe('日历启用偏好迁移', () => {
  it('迁移旧标识，保留其他偏好并去重', () => {
    expect(migrate(source(['other', 'calendar', 'personal-calendar'])).writes).toEqual([
      {
        target: { locator: 'doc:capabilities/disabled.json', selector: '/ids' },
        value: ['other', 'personal-calendar'],
      },
    ]);
  });

  it('新格式和缺失的旧来源保持空操作', () => {
    for (const input of [
      source(['personal-calendar']),
      source(null),
      source([1]),
      { sources: {} },
    ]) {
      expect(migrate(input)).toEqual({ writes: [], secretWrites: [], cleanup: [] });
    }
  });
});
