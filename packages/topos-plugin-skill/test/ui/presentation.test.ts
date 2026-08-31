import { describe, expect, it } from 'vitest';
import { createPresentationRegistry } from '@topos/ui-extension';
import { owner, presentation } from '@/ui/index.js';

describe('插件呈现清单生命周期', () => {
  it('工具声明随插件归属注册并完整释放', () => {
    const registry = createPresentationRegistry();
    const dispose = registry.register(owner, presentation);
    const names = Object.keys(presentation.tools ?? {});
    expect(names).toHaveLength(2);
    for (const name of names) {
      expect(registry.tool(name)?.owner).toBe(owner);
    }
    dispose();
    for (const name of names) {
      expect(registry.tool(name)).toBeUndefined();
    }
  });
});
