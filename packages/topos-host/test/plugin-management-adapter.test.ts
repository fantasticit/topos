import { describe, expect, it } from 'vitest';
import { hostControlFacts } from '@/plugin-adapter.js';
import { withHost } from '@/../test/support.js';

describe('插件管理Adapter', () => {
  it('仅接受包owner且拒绝删除静态发行插件', async () => {
    await withHost(async (host) => {
      const adapter = hostControlFacts(host);
      await expect(adapter.removePlugin('../outside')).rejects.toMatchObject({
        code: 'INVALID_PLUGIN_OWNER',
      });
      await expect(adapter.removePlugin('@topos/plugin-work')).rejects.toMatchObject({
        code: 'BUILTIN_PLUGIN_IMMUTABLE',
      });
    });
  });
});
