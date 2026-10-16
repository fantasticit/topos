/**
 * **本插件的召唤目录与团队运行事实**（G4 / C6-4，自宿主 `summon-rpc` / `summon-workspace-agent` /
 * `summon-capability` / `run-wiring-team` 的团队部分迁入）。
 *
 * 守的几件事：工作区小队与自建 Agent 进对的那一栏、同名时小队赢、自建 Agent 的人格逐格来自档案、
 * 外部运行方式不交人格而声明不由主模型作答、删除只删工作区那一份、召唤引用指向团队时物化团队配置（含名单
 * 运行方式标签与可写根）、不指向团队时只交管理面、组合根不支持召唤时连管理面也不交、管理面的改选
 * 落到正确的提供方上。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { EXPERT_PACKAGE_SUMMON_PROVIDER, type SummonRef } from '@topos/core/protocol';
import type { PluginRunContext } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TEAM_SUMMON_PROVIDER } from '@/browser';
import { teamRunFactsOf } from '@/node/runtime-facts';
import { teamsDirOf } from '@/node/source';
import { teamSummonProvider } from '@/node/summon-catalog';

import { makeAgentFixture, type AgentFixture } from '../support/agent-fixture.js';

const TEAM_MD = [
  '---',
  'name: review',
  'description: 评审团',
  'leader: planner',
  'quickPrompts: 帮我评审这次变更, 看看有没有阻断项',
  '---',
  '',
  '## 团章',
  '',
  '把变更评审到可以合并。',
  '',
  '## 成员',
  '',
  '- 审阅: reviewer',
  '',
].join('\n');

const PROFILE = {
  id: 'ws-backend-architect',
  displayName: '后端架构师',
  description: '深耕分布式系统',
  instructions: '先给方案再动手。',
  expert: 'backend-expert',
  tools: ['Read'],
  writable: false,
  runtime: { kind: 'topos' },
  avatar: 'avatars/ws-backend-architect.png',
  tags: ['后端架构'],
  quickPrompts: ['优化数据库架构'],
};

const fixtures: AgentFixture[] = [];

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((one) => one.cleanup()));
});

async function workspace() {
  const fixture = await makeAgentFixture({ attempts: [] });
  fixtures.push(fixture);
  return fixture.workspace;
}

async function writeTeam(ws: Awaited<ReturnType<typeof workspace>>, name: string, body: string) {
  const dir = path.join(teamsDirOf(ws.scope.paths), name);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'TEAM.md'), body, 'utf8');
}

async function writeProfile(
  ws: Awaited<ReturnType<typeof workspace>>,
  profile: Record<string, unknown>,
) {
  const dir = path.join(ws.scope.paths.dir, 'agents');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${String(profile.id)}.json`), JSON.stringify(profile), 'utf8');
}

describe('召唤目录：工作区小队与自建 Agent', () => {
  it('小队进「一组」、自建 Agent 进「一位」，展示面原样带出', async () => {
    const ws = await workspace();
    await writeTeam(ws, 'review', TEAM_MD);
    await writeProfile(ws, PROFILE);

    const listed = await teamSummonProvider().list({ workspace: ws });

    expect(listed.find((one) => one.id === 'review')).toMatchObject({
      shape: 'group',
      lead: 'planner',
      quickPrompts: ['帮我评审这次变更', '看看有没有阻断项'],
      removable: true,
    });
    expect(listed.find((one) => one.id === PROFILE.id)).toMatchObject({
      shape: 'agent',
      lead: 'backend-expert',
      displayName: '后端架构师',
      tags: ['后端架构'],
      workspaceId: ws.workspaceId,
      avatar: 'agents/avatars/ws-backend-architect.png',
    });
  });

  it('小队与自建 Agent 同名时小队赢，目录里只有一张', async () => {
    const ws = await workspace();
    await writeTeam(ws, 'review', TEAM_MD);
    await writeProfile(ws, { ...PROFILE, id: 'review' });

    const listed = await teamSummonProvider().list({ workspace: ws });

    expect(listed.filter((one) => one.id === 'review').map((one) => one.shape)).toEqual(['group']);
    expect(await teamSummonProvider().resolve({ workspace: ws }, 'review')).toEqual({});
  });

  it('召唤自建 Agent：人格每一格来自档案，正文是 instructions、名字是 expert', async () => {
    const ws = await workspace();
    await writeProfile(ws, PROFILE);

    const resolution = await teamSummonProvider().resolve({ workspace: ws }, PROFILE.id);

    expect(resolution?.persona).toMatchObject({
      name: 'backend-expert',
      body: '先给方案再动手。',
      tools: ['Read'],
    });
    expect(resolution?.unrouted).toBeUndefined();
  });

  it('外部运行方式的自建 Agent 不交人格、声明不由主模型作答——不让主模型顶着它的人设作答', async () => {
    const ws = await workspace();
    await writeProfile(ws, {
      ...PROFILE,
      runtime: { kind: 'local-cli', provider: 'claude', command: 'claude' },
    });

    const resolution = await teamSummonProvider().resolve({ workspace: ws }, PROFILE.id);

    expect(resolution?.persona).toBeUndefined();
    // 拒绝那一句点名的是这一位：同时开着几条会话的用户才知道坏的是哪一条。
    expect(resolution?.unrouted?.message).toContain('后端架构师');
  });

  it('不存在、或标识不是安全路径段时答「不在本目录」', async () => {
    const ws = await workspace();

    expect(await teamSummonProvider().resolve({ workspace: ws }, '查无此人')).toBeUndefined();
    expect(await teamSummonProvider().resolve({ workspace: ws }, '../etc')).toBeUndefined();
  });

  it('删除只删工作区里写的小队；自建 Agent 与不存在的一律不可删', async () => {
    const ws = await workspace();
    await writeTeam(ws, 'review', TEAM_MD);
    await writeProfile(ws, PROFILE);
    const provider = teamSummonProvider();

    expect(await provider.remove?.({ workspace: ws }, PROFILE.id)).toBe(false);
    expect(await provider.remove?.({ workspace: ws }, 'review')).toBe(true);
    expect((await provider.list({ workspace: ws })).map((one) => one.id)).toEqual([PROFILE.id]);
  });

  it('声明能让带名单的专家包协同工作', () => {
    expect(teamSummonProvider().packageGroups).toBe(true);
  });
});

function contextOf(
  ws: Awaited<ReturnType<typeof workspace>>,
  summon?: { current?: SummonRef; select: (ref: SummonRef | undefined) => Promise<void> },
): PluginRunContext {
  return {
    workspace: ws,
    model: {},
    policy: {},
    experts: { list: async () => ['planner', 'reviewer'], load: async () => null } as never,
    expertPackages: [],
    sessionId: 's1',
    environment: {},
    delegatedWritableRootsByMode: { readOnly: ['/land'], workspaceWrite: ['/land'] },
    ...(summon === undefined ? {} : { summon }),
  };
}

describe('团队运行事实', () => {
  it('召唤引用指向本插件的小队时物化团队配置，名单带运行方式标签，可写根原样交下', async () => {
    const ws = await workspace();
    await writeTeam(ws, 'review', TEAM_MD);
    await writeProfile(ws, {
      ...PROFILE,
      id: 'reviewer',
      expert: 'reviewer',
      runtime: { kind: 'local-cli', provider: 'codex', command: 'codex' },
    });
    const select = vi.fn(async () => {});

    const facts = await teamRunFactsOf(
      contextOf(ws, { current: { provider: TEAM_SUMMON_PROVIDER, id: 'review' }, select }),
    );

    expect(facts.team?.actor).toEqual({ team: 'review', role: 'leader' });
    expect(facts.team?.memberRuntimes).toEqual({ reviewer: '本机 Codex' });
    expect(facts.team?.extraWritableRootsByMode).toEqual({
      readOnly: ['/land'],
      workspaceWrite: ['/land'],
    });
    // 带着团队就没有管理面：换团队是用户在界面上做的事（与 `teamPromptFlags` 同一判据）。
    expect(facts.admin).toBeUndefined();
  });

  it('召唤引用不指向团队时只交管理面；组合根不支持召唤时连管理面也不交', async () => {
    const ws = await workspace();
    const select = vi.fn(async () => {});

    const agent = await teamRunFactsOf(
      contextOf(ws, {
        current: { provider: EXPERT_PACKAGE_SUMMON_PROVIDER, id: 'ui-designer' },
        select,
      }),
    );
    const bare = await teamRunFactsOf(contextOf(ws));

    expect(agent.team).toBeUndefined();
    // 已登记的名字随管理面一起交出去，渲染进 `64-team-admin.md`。
    expect(agent.admin?.roster).toEqual({ teams: [], experts: ['planner', 'reviewer'] });
    expect(bare).toEqual({});
  });

  it('引用了不存在的小队当场抛，不安静地少一个团队', async () => {
    const ws = await workspace();

    await expect(
      teamRunFactsOf(
        contextOf(ws, {
          current: { provider: TEAM_SUMMON_PROVIDER, id: '查无此团' },
          select: vi.fn(),
        }),
      ),
    ).rejects.toThrow('查无此团');
  });

  it('成员引用了不存在的专家当场抛', async () => {
    const ws = await workspace();
    await writeTeam(ws, 'review', TEAM_MD.replace('- 审阅: reviewer', '- 审阅: ghost'));

    await expect(
      teamRunFactsOf(
        contextOf(ws, {
          current: { provider: TEAM_SUMMON_PROVIDER, id: 'review' },
          select: vi.fn(),
        }),
      ),
    ).rejects.toThrow('ghost');
  });

  it('管理面改选：工作区的小队落本插件来源', async () => {
    const ws = await workspace();
    await writeTeam(ws, 'review', TEAM_MD);
    const select = vi.fn(async () => {});

    const facts = await teamRunFactsOf(contextOf(ws, { select }));
    await facts.admin?.select('review');

    expect(select).toHaveBeenCalledWith({ provider: TEAM_SUMMON_PROVIDER, id: 'review' });
  });
});
