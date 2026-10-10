/**
 * 团队插件 Agent 控制面的**拒绝与边角**（正向的保存 / 列举 / 删除在 `test/agent-control.test.ts`）。
 *
 * - 工作区：显式给的优先，给了空串即参数错误，都没有时要求先选；
 * - 保存：本机目录必须真实存在且是目录；外部运行方式的专家资产不带工具，只读档如实写成只读；
 * - 删除：找不到、仍被小队（主理人或成员）引用时拒绝；同一专家还有别的档案在用时保留专家资产；
 * - 验证远程：档案引用的凭据环境变量没设时不发请求。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { handleAgentControl } from '@/node/agent-control.js';
import { handleTeamControl } from '@/node/team-control.js';

import { makeAgentFixture, type AgentFixture } from '../support/agent-fixture.js';

let fixture: AgentFixture;

function hostOf(
  overrides: { selectedWorkspaceId?: string | undefined; env?: Record<string, string> } = {},
) {
  const workspaceOf = vi.fn(async () => fixture.workspace);
  const selected = 'selectedWorkspaceId' in overrides ? overrides.selectedWorkspaceId : 'w1';
  return {
    process: fixture.runtime,
    env: overrides.env ?? {},
    ...(selected === undefined ? {} : { selectedWorkspaceId: selected }),
    workspaceOf,
  };
}

function profile(overrides: Record<string, unknown> = {}) {
  return {
    id: 'reviewer',
    displayName: '评审',
    description: '评审改动',
    instructions: '逐项核对。',
    expert: 'fixture-reviewer',
    tools: ['Read'],
    runtime: { kind: 'topos' },
    ...overrides,
  };
}

function localProfile(overrides: Record<string, unknown> = {}) {
  return profile({
    id: 'local',
    expert: 'local',
    writable: false,
    runtime: { kind: 'local-cli', provider: 'claude', command: '/opt/bin/claude' },
    ...overrides,
  });
}

beforeEach(async () => {
  fixture = await makeAgentFixture({ attempts: [] });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await fixture.cleanup();
});

describe('选哪个工作区', () => {
  it('显式给的优先；给了空串是参数错误；都没有时要求先选', async () => {
    const host = hostOf();
    await handleAgentControl(host, 'team.agents.list', { workspaceId: 'w9' });
    expect(host.workspaceOf).toHaveBeenCalledWith('w9');

    await expect(
      handleAgentControl(host, 'team.agents.list', { workspaceId: ' ' }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(
      handleAgentControl(hostOf({ selectedWorkspaceId: undefined }), 'team.agents.list', {}),
    ).rejects.toMatchObject({ code: 'WORKSPACE_REQUIRED' });
  });
});

describe('保存', () => {
  it('本机工作目录或附加目录不存在、或不是目录时拒绝，不落任何字节', async () => {
    const file = path.join(fixture.home, 'not-a-dir.txt');
    fs.writeFileSync(file, 'x');
    for (const extra of [
      { workdir: path.join(fixture.home, 'missing') },
      { workdir: file },
      { extraDirs: [path.join(fixture.home, 'missing')] },
    ]) {
      await expect(
        handleAgentControl(hostOf(), 'team.agents.save', { profile: localProfile(extra) }),
      ).rejects.toMatchObject({ code: 'AGENT_WORKDIR_MISSING' });
    }

    expect(await handleAgentControl(hostOf(), 'team.agents.list', {})).toEqual({ profiles: [] });
  });

  it('外部运行方式的专家资产不带工具；只读档写成只读；档案上的头像串原样保留', async () => {
    await handleAgentControl(hostOf(), 'team.agents.save', {
      profile: localProfile({ workdir: fixture.home, avatar: 'avatars/local.png' }),
    });

    const expert = JSON.parse(String(await fixture.workspace.experts.load('local'))) as {
      tools: unknown;
      mode: unknown;
    };
    expect(expert).toMatchObject({ tools: [], mode: 'read-only' });
    expect(await handleAgentControl(hostOf(), 'team.agents.list', {})).toMatchObject({
      profiles: [{ id: 'local', avatar: 'avatars/local.png', workdir: fixture.home }],
    });
  });

  it('头像串是空白时是参数错误', async () => {
    await expect(
      handleAgentControl(hostOf(), 'team.agents.save', { profile: profile({ avatar: '' }) }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });
});

describe('删除', () => {
  it('找不到时拒绝', async () => {
    await expect(
      handleAgentControl(hostOf(), 'team.agents.remove', { id: 'ghost' }),
    ).rejects.toMatchObject({ code: 'AGENT_NOT_FOUND' });
  });

  it.each([
    ['主理人', { leader: 'fixture-reviewer', members: [{ name: '复核', expert: 'other' }] }],
    ['成员', { leader: 'other', members: [{ name: '复核', expert: 'fixture-reviewer' }] }],
  ])('仍被小队的%s引用时拒绝，档案留着', async (_role, roster) => {
    await handleAgentControl(hostOf(), 'team.agents.save', { profile: profile() });
    await handleTeamControl(hostOf(), 'team.save', {
      config: { name: 'quality', description: '质量', charter: '先验证。', ...roster },
    });

    await expect(
      handleAgentControl(hostOf(), 'team.agents.remove', { id: 'reviewer' }),
    ).rejects.toMatchObject({ code: 'AGENT_IN_USE' });
    expect(await handleAgentControl(hostOf(), 'team.agents.list', {})).toMatchObject({
      profiles: [{ id: 'reviewer' }],
    });
  });

  it('同一专家还有别的档案在用时，删掉一份档案保留专家资产', async () => {
    await handleAgentControl(hostOf(), 'team.agents.save', { profile: profile() });
    await handleAgentControl(hostOf(), 'team.agents.save', {
      profile: profile({ id: 'reviewer-2', displayName: '评审二' }),
    });

    await handleAgentControl(hostOf(), 'team.agents.remove', { id: 'reviewer' });

    expect(await fixture.workspace.experts.load('fixture-reviewer')).not.toBeNull();
    await handleAgentControl(hostOf(), 'team.agents.remove', { id: 'reviewer-2' });
    expect(await fixture.workspace.experts.load('fixture-reviewer')).toBeNull();
  });
});

describe('验证远程 Agent', () => {
  it('引用的凭据环境变量没设时拒绝，一个请求都不发', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    await expect(
      handleAgentControl(hostOf(), 'team.agents.probe', {
        agentCardUrl: 'https://127.0.0.1/card.json',
        bearerTokenEnv: 'REMOTE_TOKEN',
      }),
    ).rejects.toMatchObject({ code: 'AGENT_CREDENTIAL_MISSING' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('设了时带上凭据去读 Agent Card', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ name: 'Remote', url: 'https://127.0.0.1/a2a' }), {
          status: 200,
        }),
    );
    vi.stubGlobal('fetch', fetch);

    await expect(
      handleAgentControl(hostOf({ env: { REMOTE_TOKEN: 'tk' } }), 'team.agents.probe', {
        agentCardUrl: 'https://127.0.0.1/card.json',
        bearerTokenEnv: 'REMOTE_TOKEN',
      }),
    ).resolves.toMatchObject({ name: 'Remote', endpoint: 'https://127.0.0.1/a2a' });
    expect(fetch).toHaveBeenCalledWith(
      'https://127.0.0.1/card.json',
      expect.objectContaining({ headers: { authorization: 'Bearer tk' } }),
    );
  });
});
