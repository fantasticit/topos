/**
 * **召唤接管**（C8-4）：召唤一位外部运行方式的自建 Agent 时，本插件经成员运行时槽把会话交给
 * 恰好一个贡献者；换走或取消召唤时收回；贡献者不在、有歧义或运行方式召唤不进对话时当场拒，
 * 且这次改选一个字都不落定。措辞不进断言，只判三段齐全与点名。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { WorkspaceContext } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import type { PluginSlotLease, PluginSummonTransitionContext } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MEMBER_RUNTIMES_SLOT, type MemberRuntimeSessionRequest } from '@/member-runtimes';
import { teamSummonProvider } from '@/node/summon-catalog';
import {
  remoteTakeoverCopy,
  summonTakeoverMessage,
  takeoverNotRoutedCopy,
  takeoverUnavailableCopy,
} from '@/node/summon-takeover';
import type { AgentProfile } from '@/agent-profile';

import { makeAgentFixture, type AgentFixture } from '../support/agent-fixture.js';

const LOCAL = {
  id: 'ws-cli-reviewer',
  displayName: '接口契约审阅者',
  description: '审阅接口契约',
  instructions: '只改动被点名的文件。',
  expert: 'cli-contract-reviewer',
  tools: [],
  runtime: { kind: 'local-cli', provider: 'claude', command: 'claude' },
};
const TOPOS = { ...LOCAL, id: 'ws-topos-reviewer', runtime: { kind: 'topos' } };
const REMOTE = {
  ...LOCAL,
  id: 'ws-remote-reviewer',
  runtime: { kind: 'a2a', agentCardUrl: 'http://127.0.0.1:9/.well-known/agent.json' },
};

const fixtures: AgentFixture[] = [];

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((one) => one.cleanup()));
});

async function workspaceWith(...profiles: Record<string, unknown>[]): Promise<WorkspaceContext> {
  const fixture = await makeAgentFixture({ attempts: [] });
  fixtures.push(fixture);
  const dir = path.join(fixture.workspace.scope.paths.dir, 'agents');
  await mkdir(dir, { recursive: true });
  for (const profile of profiles) {
    await writeFile(path.join(dir, `${String(profile.id)}.json`), JSON.stringify(profile), 'utf8');
  }
  return fixture.workspace;
}

/** 一个按 kind 贡献的合成运行时：记下每次接管请求，并照规矩落定一次。 */
function sessionRuntime(kind: string, owner: string) {
  const requests: Omit<MemberRuntimeSessionRequest, 'commit'>[] = [];
  const lease = {
    owner: { id: owner, version: '1.0.0', generation: 1 },
    release: () => undefined,
    value: () => ({
      kind,
      run: async () => ({ status: 'completed', text: '' }),
      async adoptSession(request: MemberRuntimeSessionRequest) {
        const { commit, ...facts } = request;
        requests.push(facts);
        await commit();
      },
    }),
  };
  return { lease, requests };
}

function contextOf(
  workspace: WorkspaceContext,
  leases: readonly PluginSlotLease[],
  change: { previous?: string; next?: string },
  commit = vi.fn(async () => undefined),
): PluginSummonTransitionContext & { commit: typeof commit } {
  return {
    workspace,
    sessionId: 's1',
    ...change,
    slots: { consumers: (id: string) => (id === MEMBER_RUNTIMES_SLOT ? leases : []) },
    commit,
  };
}

const transition = (context: PluginSummonTransitionContext) =>
  teamSummonProvider().transition!(context);

describe('召唤接管：交给槽上恰好一个承担它的贡献者', () => {
  it('本机运行方式的那一位交给贡献者，带着行为指令与缺省工作目录', async () => {
    const ws = await workspaceWith(LOCAL);
    const runtime = sessionRuntime('local-cli', '@fixture/runtime');
    const context = contextOf(ws, [runtime.lease], { next: LOCAL.id });

    await transition(context);

    expect(runtime.requests).toEqual([
      {
        workspaceId: ws.workspaceId,
        workspaceRoot: ws.scope.root,
        sessionId: 's1',
        profile: {
          id: LOCAL.id,
          displayName: LOCAL.displayName,
          provider: 'claude',
          command: 'claude',
          instructions: LOCAL.instructions,
        },
      },
    ]);
    expect(context.commit).toHaveBeenCalledTimes(1);
    // 接管的那一个登记为代管方：本插件停用时平台据它收回。
    expect(context.commit).toHaveBeenCalledWith({ delegates: ['@fixture/runtime'] });
  });

  it('不接管时（内置运行方式、取消召唤）不登记任何代管方', async () => {
    const ws = await workspaceWith(LOCAL, TOPOS);
    const runtime = sessionRuntime('local-cli', '@fixture/runtime');
    const toTopos = contextOf(ws, [runtime.lease], { previous: LOCAL.id, next: TOPOS.id });
    const cleared = contextOf(ws, [runtime.lease], { previous: LOCAL.id });

    await transition(toTopos);
    await transition(cleared);

    expect(toTopos.commit).toHaveBeenCalledWith(undefined);
    expect(cleared.commit).toHaveBeenCalledWith(undefined);
  });

  it('换成内置运行方式的那一位、或取消召唤时收回：贡献者收到不带档案的请求', async () => {
    const ws = await workspaceWith(LOCAL, TOPOS);
    const runtime = sessionRuntime('local-cli', '@fixture/runtime');

    await transition(contextOf(ws, [runtime.lease], { previous: LOCAL.id, next: TOPOS.id }));
    await transition(contextOf(ws, [runtime.lease], { previous: LOCAL.id }));

    expect(runtime.requests.map((one) => one.profile)).toEqual([undefined, undefined]);
  });

  it('只交给承担那一种运行方式的贡献者，别的贡献者收回', async () => {
    const ws = await workspaceWith(LOCAL);
    const local = sessionRuntime('local-cli', '@fixture/local');
    const other = sessionRuntime('other-kind', '@fixture/other');

    await transition(contextOf(ws, [other.lease, local.lease], { next: LOCAL.id }));

    expect(local.requests.map((one) => one.profile?.id)).toEqual([LOCAL.id]);
    expect(other.requests.map((one) => one.profile)).toEqual([undefined]);
  });
});

describe('召唤接管：接管不了就当场拒，且不落定', () => {
  it.each([
    ['贡献者不在', [] as const, 'SUMMON_NEEDS_CAPABILITY'],
    ['同一运行方式两个贡献者', ['@fixture/a', '@fixture/b'] as const, 'SUMMON_NEEDS_CAPABILITY'],
  ])('%s', async (_name, owners, code) => {
    const ws = await workspaceWith(LOCAL);
    const runtimes = owners.map((owner) => sessionRuntime('local-cli', owner));
    const context = contextOf(
      ws,
      runtimes.map((one) => one.lease),
      { next: LOCAL.id },
    );

    const failure = await transition(context).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(ControlError);
    expect((failure as ControlError).code).toBe(code);
    expect((failure as Error).message).toContain(LOCAL.displayName);
    expect(context.commit).not.toHaveBeenCalled();
    expect(runtimes.flatMap((one) => one.requests)).toEqual([]);
  });

  it('远程 Agent 服务召唤不进对话', async () => {
    const ws = await workspaceWith(REMOTE);
    const runtime = sessionRuntime('local-cli', '@fixture/runtime');
    const context = contextOf(ws, [runtime.lease], { next: REMOTE.id });

    await expect(transition(context)).rejects.toMatchObject({
      code: 'SUMMON_RUNTIME_UNSUPPORTED',
    });
    expect(context.commit).not.toHaveBeenCalled();
  });
});

describe('拒绝那几句：三段俱全，且点名是哪一位', () => {
  const profile = LOCAL as unknown as AgentProfile;

  it.each([
    ['贡献者不在', () => takeoverUnavailableCopy(profile, false)],
    ['有歧义', () => takeoverUnavailableCopy(profile, true)],
    ['远程服务不支持', () => remoteTakeoverCopy(REMOTE as unknown as AgentProfile)],
    ['没接上运行时', () => takeoverNotRoutedCopy(profile)],
  ])('%s', (_name, make) => {
    const copy = make();

    for (const segment of [copy.what, copy.why, copy.next]) {
      expect(segment.length).toBeGreaterThan(0);
    }
    expect(new Set([copy.what, copy.why, copy.next]).size).toBe(3);
    expect(copy.what).toContain(LOCAL.displayName);
    expect(summonTakeoverMessage(copy)).toBe(`${copy.what}${copy.why}${copy.next}`);
  });
});
