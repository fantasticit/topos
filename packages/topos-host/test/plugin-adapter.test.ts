import { describe, expect, it } from 'vitest';
import { hostControlFacts } from '@/plugin-adapter.js';
import { withHost } from '@/../test/support.js';

describe('插件通用配置 Adapter', () => {
  it('按命名空间合并配置且隔离无关口袋', async () => {
    await withHost(async (host) => {
      const facts = hostControlFacts(host);
      await Promise.all([
        facts.updateConfiguration('fixture.one', { first: 1 }),
        facts.updateConfiguration('fixture.two', { other: 2 }),
      ]);
      await facts.updateConfiguration('fixture.one', { second: 3 });
      expect(await facts.configuration('fixture.one')).toEqual({ first: 1, second: 3 });
      expect(await facts.configuration('fixture.two')).toEqual({ other: 2 });
      expect(facts.selectedWorkspaceId).toBeNull();
      expect(facts.environment).toBe(host.env);
    });
  });
});
