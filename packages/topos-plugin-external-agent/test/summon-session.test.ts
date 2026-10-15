/**
 * **召唤接管**（C8-4，自宿主 `summon-external-runtime.ts` 迁入）：召唤一位由本机命令行执行的
 * Agent 时把会话绑给本插件；绑的是「Agent 运行时」那一档里当下那一条；重复召唤同一位不动绑定；
 * 落定失败恢复旧绑定；解绑时掐掉在飞的任务；那一档里没有可用的运行时当场拒且不落定。
 */
import { describe, expect, it, vi } from 'vitest';

import { readExternalConfig, removeExternalProfile, upsertExternalProfile } from '@/config.js';
import { externalMemberRuntime } from '@/member-runtime.js';
import { bindExternalSession, readExternalBinding } from '@/session-binding.js';
import {
  EXTERNAL_SUMMON_BINDING_EVENT,
  releaseExternalSummonSession,
  runtimeProfileOf,
  runtimeUnavailableCopy,
  type ExternalSummonProfile,
} from '@/summon-session.js';
import { managerFixture } from '@test/manager-fixture.js';

const PROFILE: ExternalSummonProfile = {
  id: 'ws-cli-reviewer',
  displayName: '接口契约审阅者',
  provider: 'claude',
  command: 'claude',
  instructions: '只改动被点名的文件。',
};
const SCOPE = { userId: 'local', workspaceId: 'w1' };

async function rig() {
  const { docs } = managerFixture();
  await upsertExternalProfile(docs, {
    id: 'claude',
    name: 'Claude Code',
    provider: 'claude',
    command: '/opt/bin/claude',
    enabled: true,
  });
  const appended: unknown[] = [];
  const cancelTask = vi.fn(async () => undefined);
  const runtime = {
    cancelTask,
    openSession: async () => ({
      log: { append: async (events: unknown[]) => appended.push(...events) },
    }),
  };
  const ports = { userId: SCOPE.userId, docs, runtime: runtime as never };
  const contribution = externalMemberRuntime(
    () => undefined,
    () => ports,
  );
  const adopt = (
    profile: ExternalSummonProfile | undefined,
    commit = vi.fn(async () => undefined),
  ) =>
    contribution.adoptSession({
      workspaceId: SCOPE.workspaceId,
      workspaceRoot: '/ws',
      sessionId: 's1',
      profile,
      commit,
    });
  const binding = () => readExternalBinding(docs, 's1', SCOPE);
  return { docs, appended, cancelTask, adopt, binding, ports };
}

describe('召唤接管：绑定', () => {
  it('绑到那一档里当下那一条，带着行为指令，缺省在工作区根上干活，并留一条不进模型的留痕', async () => {
    const { adopt, binding, appended } = await rig();
    const commit = vi.fn(async () => undefined);

    await adopt(PROFILE, commit);

    expect(await binding()).toMatchObject({
      agent: 'claude',
      project: '/ws',
      instructions: PROFILE.instructions,
      summoned: PROFILE.id,
    });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(appended).toEqual([
      expect.objectContaining({
        extType: EXTERNAL_SUMMON_BINDING_EVENT,
        modelProjection: { version: 1, kind: 'none' },
      }),
    ]);
  });

  it('重复召唤同一位时不动绑定，外部会话的续接（taskId）不被清掉', async () => {
    const { adopt, binding, docs } = await rig();
    await adopt(PROFILE);
    const key = (await docs.list()).find((one) => one.includes('/sessions/'))!;
    await docs.write(key, JSON.stringify({ ...(await binding())!, taskId: 't1' }));

    await adopt(PROFILE);

    expect((await binding())?.taskId).toBe('t1');
  });

  it('落定失败时恢复旧绑定，不留下半次转换', async () => {
    const { adopt, binding } = await rig();
    await adopt(PROFILE);

    await expect(
      adopt(
        { ...PROFILE, id: 'other', instructions: '另一位。' },
        vi.fn(async () => {
          throw new Error('故障注入');
        }),
      ),
    ).rejects.toThrow('故障注入');

    expect(await binding()).toMatchObject({ summoned: PROFILE.id });
  });

  it('那一档里没有可用的运行时时当场拒（三段点名这一位），且不落定、不绑定', async () => {
    const { adopt, binding, docs } = await rig();
    // 把那一档清空：这正是「用户还没配过任何运行时」的形态。
    for (const one of (await readExternalConfig(docs)).profiles) {
      await removeExternalProfile(docs, one.id);
    }
    const commit = vi.fn(async () => undefined);

    await expect(adopt(PROFILE, commit)).rejects.toMatchObject({
      code: 'SUMMON_RUNTIME_UNAVAILABLE',
      message: expect.stringContaining(PROFILE.displayName),
    });
    expect(commit).not.toHaveBeenCalled();
    expect(await binding()).toBeUndefined();
  });

  it('运行时未就绪：接管当场拒，收回直接落定', async () => {
    const contribution = externalMemberRuntime(() => undefined);
    const commit = vi.fn(async () => undefined);
    const request = { workspaceId: 'w1', workspaceRoot: '/ws', sessionId: 's1', commit };

    await expect(contribution.adoptSession({ ...request, profile: PROFILE })).rejects.toMatchObject(
      {
        code: 'SUMMON_RUNTIME_UNAVAILABLE',
      },
    );
    await contribution.adoptSession(request);

    expect(commit).toHaveBeenCalledTimes(1);
  });
});

describe('召唤接管：解绑', () => {
  it('收回时解绑并掐掉在飞的那条任务；掐不动不拖累这次改选', async () => {
    const { adopt, binding, docs, cancelTask } = await rig();
    await adopt(PROFILE);
    const key = (await docs.list()).find((one) => one.includes('/sessions/'))!;
    await docs.write(key, JSON.stringify({ ...(await binding())!, taskId: 't1' }));
    cancelTask.mockRejectedValueOnce(new Error('任务已结束'));

    await adopt(undefined);

    expect(await binding()).toBeUndefined();
    expect(cancelTask).toHaveBeenCalledWith('t1', 's1', 'w1');
  });
});

describe('平台收回（召唤提供方停用、召唤由平台取消）', () => {
  it('召唤来的绑定解除并掐掉在飞的任务', async () => {
    const { adopt, binding, docs, cancelTask, ports } = await rig();
    await adopt(PROFILE);
    const key = (await docs.list()).find((one) => one.includes('/sessions/'))!;
    await docs.write(key, JSON.stringify({ ...(await binding())!, taskId: 't1' }));

    await releaseExternalSummonSession(ports, { sessionId: 's1', workspaceId: 'w1' });

    expect(await binding()).toBeUndefined();
    expect(cancelTask).toHaveBeenCalledWith('t1', 's1', 'w1');
  });

  it('固定执行引擎的绑定不是召唤给的：原样留着', async () => {
    const { binding, docs, cancelTask, ports } = await rig();
    await bindExternalSession(docs, {
      engine: 'external',
      ...SCOPE,
      sessionId: 's1',
      agent: 'claude',
      project: '/ws',
    });

    await releaseExternalSummonSession(ports, { sessionId: 's1', workspaceId: 'w1' });

    expect(await binding()).toMatchObject({ agent: 'claude' });
    expect(cancelTask).not.toHaveBeenCalled();
  });
});

describe('「Agent 运行时」那一档是唯一真相', () => {
  const runtime = { provider: 'claude', command: 'claude' } as const;
  const entry = (id: string, command: string, enabled = true) => ({
    id,
    name: 'Claude Code',
    provider: 'claude' as const,
    command,
    enabled,
  });

  it('命令被改过之后仍按厂家回到那一档上取当下那一份', () => {
    expect(runtimeProfileOf([entry('claude', '/opt/bin/claude')], runtime)?.command).toBe(
      '/opt/bin/claude',
    );
  });

  it('同一家配了两条时，命令完全相同的那一条赢', () => {
    expect(
      runtimeProfileOf(
        [entry('claude-next', '/opt/bin/claude'), entry('claude', 'claude')],
        runtime,
      )?.id,
    ).toBe('claude');
  });

  it('停用的一条不算数', () => {
    expect(runtimeProfileOf([entry('claude', 'claude', false)], runtime)).toBeUndefined();
  });

  it('拒绝那句三段俱全且点名这一位', () => {
    const copy = runtimeUnavailableCopy(PROFILE);

    expect(new Set([copy.what, copy.why, copy.next]).size).toBe(3);
    expect(copy.what).toContain(PROFILE.displayName);
  });
});
