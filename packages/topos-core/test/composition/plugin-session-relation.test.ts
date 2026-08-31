import { describe, expect, it } from 'vitest';
import { pluginSessionRelationOf } from '@/composition/plugin-session-relation.js';

describe('插件派生会话声明', () => {
  const declarations = [
    { marker: '--child-', attribution: 'invocation' as const },
    { marker: '--member-', attribution: 'parent' as const },
  ];
  it('跨标记嵌套取最近父，会话身份不依赖能力启用状态', () => {
    expect(pluginSessionRelationOf('root--child-a--member-b', declarations)).toEqual({
      parentSessionId: 'root--child-a',
      relationId: 'b',
      attribution: 'parent',
    });
    expect(pluginSessionRelationOf('root--member-b--child-c', declarations)).toEqual({
      parentSessionId: 'root--member-b',
      relationId: 'c',
      attribution: 'invocation',
    });
    expect(pluginSessionRelationOf('root', declarations)).toBeUndefined();
    expect(pluginSessionRelationOf('root--child-', declarations)).toBeUndefined();
  });
});
