/**
 * 落点基线：集成目录改走平台布局之后，用户已有的 MCP 状态必须逐字节同址。
 * 字面量就是改动之前插件自己 `join(home, 'users', uid, 'integrations')` 拼出来的路径。
 */
import path from 'node:path';

import { createAgentHomeLayout } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { mcpControlIntegrationRoot, mcpIntegrationRoot, mcpUserIdOf } from '@/user-scope.js';

const home = path.join(path.sep, 'srv', 'topos');

describe('MCP 的用户层集成目录', () => {
  it('等于改动前自拼的路径，用户标识缺省时落在默认用户下', () => {
    expect(mcpIntegrationRoot({ home }, 'u1')).toBe(path.join(home, 'users', 'u1', 'integrations'));
    expect(mcpControlIntegrationRoot({ home })).toBe(
      path.join(home, 'users', 'local', 'integrations'),
    );
    expect(mcpUserIdOf({})).toBe('local');
    expect(mcpUserIdOf({ userId: 'u1' })).toBe('u1');
  });

  it('优先采用调用方进程自带的布局，两条来源给出同一处', () => {
    const layout = createAgentHomeLayout(home);
    expect(mcpIntegrationRoot({ home, layout }, 'u1')).toBe(mcpIntegrationRoot({ home }, 'u1'));
    expect(mcpControlIntegrationRoot({ home, userId: 'u1', runtime: { layout } })).toBe(
      layout.user('u1').dataDir('integrations'),
    );
  });
});
