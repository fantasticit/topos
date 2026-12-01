/**
 * **引擎 × 工作区 × 档位只授权一次**（用户裁决）：同一工作区同一引擎改用更低档位不再问，升档、换
 * 工作区、换引擎各问一次；「完全放行」不弹卡（权限菜单里已有二次确认），确认即记作该档授权。
 * 同意记录在插件自己的工作区数据下，重启后仍有效。
 */
import { describe, expect, it } from 'vitest';

import type { InputRequest } from '@topos/core';
import type { SessionEnginePermission } from '@topos/plugin-contract';

import { accessOfPermission } from '@/engine/engines.js';
import { engineTaskAuthorizer } from '@/engine/engine-consent.js';
import type { ExternalTask, TaskAuthorization } from '@/task-types.js';
import { managerFixture } from '@test/manager-fixture.js';

function authorization(
  provider: 'codex' | 'claude',
  permission: SessionEnginePermission,
  workspaceId = 'w1',
): TaskAuthorization {
  const task = {
    id: 't',
    workspaceId,
    profile: {
      id: `engine:${provider}`,
      name: provider,
      provider,
      command: provider,
      enabled: true,
      model: 'm-1',
    },
    directory: { project: `/work/${workspaceId}`, cwd: `/work/${workspaceId}` },
    access: accessOfPermission(permission),
  } as unknown as ExternalTask;
  return { task, fingerprint: 'f' };
}

function rig(answer: 'authorize-task' | 'reject' = 'authorize-task') {
  const { docs } = managerFixture();
  const asked: InputRequest[] = [];
  const authorize = (workspaceId: string) =>
    engineTaskAuthorizer(
      async (request) => {
        asked.push(request);
        return { outcome: 'answered', choiceId: answer };
      },
      { docs, userId: 'local', workspaceId },
    );
  return { asked, authorize };
}

describe('引擎 × 工作区 × 档位授权一次', () => {
  it('首次问一次；同一档再发不问；降档不问；升档再问一次', async () => {
    const { asked, authorize } = rig();
    await expect(authorize('w1')(authorization('codex', 'ask-outside'))).resolves.toBe(true);
    await expect(authorize('w1')(authorization('codex', 'ask-outside'))).resolves.toBe(true);
    await expect(authorize('w1')(authorization('codex', 'read-only'))).resolves.toBe(true);
    expect(asked).toHaveLength(1);
    await expect(authorize('w1')(authorization('codex', 'native-auto'))).resolves.toBe(true);
    expect(asked).toHaveLength(2);
  });

  it('换工作区、换引擎各问一次', async () => {
    const { asked, authorize } = rig();
    await authorize('w1')(authorization('codex', 'ask-outside'));
    await authorize('w2')(authorization('codex', 'ask-outside', 'w2'));
    await authorize('w1')(authorization('claude', 'ask-outside'));
    expect(asked).toHaveLength(3);
  });

  it('授权卡只给两个既有选项，带上程序、模型与工作区', async () => {
    const { asked, authorize } = rig();
    await authorize('w1')(authorization('codex', 'ask-outside'));
    const card = asked[0];
    expect(card?.choices?.map((choice) => choice.id)).toEqual(['reject', 'authorize-task']);
    expect(card?.prompt).toContain('m-1');
    expect(card?.prompt).toContain('/work/w1');
  });

  it('完全放行不弹卡并记作该档授权，之后降档也不问', async () => {
    const { asked, authorize } = rig();
    await expect(authorize('w1')(authorization('claude', 'full'))).resolves.toBe(true);
    await expect(authorize('w1')(authorization('claude', 'ask-outside'))).resolves.toBe(true);
    expect(asked).toHaveLength(0);
  });

  it('拒绝不记账，下次仍问', async () => {
    const { asked, authorize } = rig('reject');
    await expect(authorize('w1')(authorization('codex', 'ask-outside'))).resolves.toBe(false);
    await expect(authorize('w1')(authorization('codex', 'ask-outside'))).resolves.toBe(false);
    expect(asked).toHaveLength(2);
  });
});
