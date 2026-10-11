/**
 * 团队插件小队控制面的**拒绝与边角**（正向的保存 / 读取 / 删除在 `test/agent-control.test.ts`，
 * 黑板在 `test/team-control-blackboard.test.ts`）。
 *
 * - 保存：上传的头像换成内容寻址引用，档案上的头像串原样保留、空白即参数错误；
 * - 读取：专家资产读坏了时展示身份退回成员名，不让整份小队读不出来；
 * - 删除：名称不安全、小队不存在时拒绝；
 * - 未知方法与没选工作区都给出可分流的错误码。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { handleTeamControl } from '@/node/team-control.js';

import { makeAgentFixture, type AgentFixture } from '../support/agent-fixture.js';
import { teamControlContextOf } from '../support/control-context.js';

let fixture: AgentFixture;

function host(selected: { readonly selectedWorkspaceId?: string } = { selectedWorkspaceId: 'w1' }) {
  return teamControlContextOf(fixture.workspace, { workspaceId: selected.selectedWorkspaceId });
}

const CONFIG = {
  name: 'quality',
  description: '质量',
  charter: '先验证，再交付。',
  leader: 'fixture-lead',
  members: [{ name: '复核', expert: 'fixture-lead' }],
};

beforeEach(async () => {
  fixture = await makeAgentFixture({ attempts: [] });
});

afterEach(async () => {
  await fixture.cleanup();
});

describe('保存小队', () => {
  it('上传的头像换成内容寻址引用；档案上的头像串原样保留', async () => {
    await handleTeamControl(host(), 'team.save', {
      config: CONFIG,
      avatar: { mediaType: 'image/png', bytes: Buffer.from('png').toString('base64') },
    });
    const uploaded = (await handleTeamControl(host(), 'team.read', { name: 'quality' })) as {
      config: { avatar?: string };
    };
    expect(uploaded.config.avatar).toMatch(/^topos-blob-v1-.+\.png$/);

    await handleTeamControl(host(), 'team.save', { config: { ...CONFIG, avatar: 'team.png' } });
    expect(await handleTeamControl(host(), 'team.read', { name: 'quality' })).toMatchObject({
      config: { avatar: 'team.png' },
    });
  });

  it('头像串是空白、或上传格式不支持时是参数错误', async () => {
    await expect(
      handleTeamControl(host(), 'team.save', { config: { ...CONFIG, avatar: ' ' } }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(
      handleTeamControl(host(), 'team.save', {
        config: CONFIG,
        avatar: { mediaType: 'image/gif', bytes: '' },
      }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(await handleTeamControl(host(), 'team.read', { name: 'quality' })).toEqual({
      body: null,
    });
  });
});

describe('读取小队', () => {
  it('专家资产读坏了时展示身份退回成员名，小队照常读得出', async () => {
    await fixture.workspace.process.docs.write(
      `${fixture.workspace.scope.paths.experts}/fixture-lead.json`,
      '{ not json',
    );
    await handleTeamControl(host(), 'team.save', { config: CONFIG });

    const read = (await handleTeamControl(host(), 'team.read', { name: 'quality' })) as {
      display: { members: readonly { role: string; displayName: string }[] };
    };

    expect(read.display.members.find((member) => member.role === 'member')).toMatchObject({
      displayName: '复核',
    });
  });
});

describe('删除小队', () => {
  it('名称不安全时是参数错误；不存在时拒绝', async () => {
    await expect(
      handleTeamControl(host(), 'team.remove', { id: '../escape' }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS', rpcCode: -32602 });
    await expect(handleTeamControl(host(), 'team.remove', { id: 'ghost' })).rejects.toMatchObject({
      code: 'TEAM_NOT_FOUND',
    });
  });
});

describe('分流', () => {
  it('未知方法与没选工作区各给一个可分流的错误码', async () => {
    await expect(handleTeamControl(host(), 'team.unknown', {})).rejects.toMatchObject({
      code: 'UNKNOWN_METHOD',
      rpcCode: -32601,
    });
    await expect(handleTeamControl(host({}), 'team.read', {})).rejects.toMatchObject({
      code: 'WORKSPACE_REQUIRED',
    });
    await expect(
      handleTeamControl(host(), 'team.read', { workspaceId: 3, name: 'quality' }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  it('黑板按作者与条数过滤', async () => {
    await expect(
      handleTeamControl(host(), 'team.blackboard.read', { team: 'quality', by: 'x', limit: 1 }),
    ).resolves.toMatchObject({ entries: [] });
    await expect(
      handleTeamControl(host(), 'team.blackboard.read', { team: 'quality', limit: Number.NaN }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });
});
