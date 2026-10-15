/**
 * 本插件给平台通用界面的只读视图里**成员卡黑板**与**团队活动**两问（`@` 候选在
 * `test/team-mention-candidates.test.ts`）：
 *
 * - 缺团队 / 会话时是参数错误，没工作区时要求先选，不认识的方法给出可分流的码；
 * - 活动视图不带团队时只回工作项树，带团队时附上这块黑板的记录与游标；
 * - 黑板视图附上本会话里有卡的工作项。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { PluginControlContext } from '@topos/plugin-node-api';

import { teamViewControl } from '@/node/team-views.js';

import { makeAgentFixture, type AgentFixture } from '../support/agent-fixture.js';

let fixture: AgentFixture;

function contextOf(overrides: Partial<PluginControlContext> = {}): PluginControlContext {
  return {
    home: fixture.home,
    workspaceId: 'w1',
    workspace: { contextOf: async () => fixture.workspace } as never,
    ...overrides,
  } as PluginControlContext;
}

const call = (context: PluginControlContext, method: string, params: Record<string, unknown>) =>
  teamViewControl.handle(context, method, params);

beforeEach(async () => {
  fixture = await makeAgentFixture({ attempts: [] });
});

afterEach(async () => {
  await fixture.cleanup();
});

describe('团队活动', () => {
  it('不带团队时只回工作项树；带团队时附上黑板记录与游标', async () => {
    const bare = await call(contextOf(), 'team.activity.read', { sessionId: 's-activity' });
    expect(bare).toEqual({ tree: [] });

    const withBoard = (await call(contextOf(), 'team.activity.read', {
      sessionId: 's-activity',
      team: 'quality',
    })) as Record<string, unknown>;
    expect(withBoard).toMatchObject({ tree: [], board: { entries: [] } });
    expect(withBoard.board).toHaveProperty('cursor');
  });

  it('缺会话时是参数错误', async () => {
    for (const params of [{}, { sessionId: '' }]) {
      await expect(call(contextOf(), 'team.activity.read', params)).rejects.toMatchObject({
        code: 'INVALID_PARAMS',
      });
    }
  });
});

describe('成员卡黑板', () => {
  it('回黑板与本会话里有卡的工作项', async () => {
    await expect(
      call(contextOf(), 'team.cards.board', { team: 'quality', sessionId: 's-board' }),
    ).resolves.toMatchObject({ entries: [], topics: [], owned: [] });
  });

  it('缺团队或会话时是参数错误', async () => {
    for (const params of [{ sessionId: 's' }, { team: '', sessionId: 's' }, { team: 'quality' }]) {
      await expect(call(contextOf(), 'team.cards.board', params)).rejects.toMatchObject({
        code: 'INVALID_PARAMS',
      });
    }
  });
});

describe('分流', () => {
  it('没有工作区、或宿主没给工作区能力时要求先选', async () => {
    for (const context of [
      contextOf({ workspaceId: undefined }),
      contextOf({ workspace: undefined }),
    ]) {
      await expect(
        call(context, 'team.activity.read', { sessionId: 's', workspaceId: '' }),
      ).rejects.toMatchObject({ code: 'WORKSPACE_REQUIRED' });
    }
  });

  it('不认识的方法给出可分流的码', async () => {
    await expect(call(contextOf(), 'team.unknown', {})).rejects.toMatchObject({
      code: 'UNKNOWN_METHOD',
    });
  });
});
