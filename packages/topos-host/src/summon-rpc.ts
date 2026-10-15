/**
 * **控制面的召唤六条**（`topos-expert-market` D4；开放召唤引用，硬切 C6-3 / G4）。
 *
 * 列出可召唤的 / 召唤一个 / 取消召唤 / 读当前带着谁 / 删除一条 / 取头像。召唤是控制面上的
 * 一次**状态变更**（它决定这一轮装不装那份人格，在 `createAgent` 那一刻定死），不是插一段
 * mention 文本。
 *
 * 引用一律是 `{ provider, id }`：平台只认识专家包（`expert-package`），其余由提供方插件解释；
 * 本文件不认识任何提供方。
 */
import type { WorkspaceContext } from '@topos/core';
import type { SummonRef } from '@topos/core/protocol';

import { failWorkspace, HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { optionalString, requiredString } from './json-rpc.js';
import { readSessionSummon } from './session-summon.js';
import { readSummonAvatar, readWorkspaceAvatar } from './summon-avatar.js';
import { applySummon, listSummonable, removeSummonable } from './summon.js';

export const SUMMON_METHODS = [
  'summon.list',
  'summon.current',
  'summon.select',
  'summon.clear',
  'summon.remove',
  'summon.avatar',
] as const;

export async function handleSummon(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspace = await host.workspaceOf(
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
  );
  if (method === 'summon.list') {
    return listSummonable(host, workspace);
  }
  if (method === 'summon.current') {
    return currentSummon(workspace, params);
  }
  if (method === 'summon.remove') {
    return removeSummon(host, workspace, params);
  }
  if (method === 'summon.avatar') {
    /*
     * **按需单取，不随 `summon.list` 一起发**（整段理由在 `summon-avatar.ts` 的文件头上）。
     * 分叉的判据是「给没给 `id`」：它说的是"包里那一位"，只在包那一路出现。
     */
    const packageId = optionalString(params, 'id');
    return packageId === undefined
      ? readWorkspaceAvatar(host, workspace, requiredString(params, 'path'))
      : readSummonAvatar(host, packageId, requiredString(params, 'path'));
  }
  if (method === 'summon.clear') {
    await applySummon(host, workspace, requiredString(params, 'sessionId'), undefined);
    // `{ summoned: null }` 而不是空对象：界面据它撤芯片，「字段没有」与「值是空」分得开。
    return { summoned: null };
  }
  return selectSummon(host, workspace, params);
}

function refOf(params: Record<string, unknown>): SummonRef {
  return { provider: requiredString(params, 'provider'), id: requiredString(params, 'id') };
}

async function removeSummon(
  host: ToposHost,
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{ provider: string; id: string; removed: true; restartRequired: boolean }> {
  const ref = refOf(params);
  if (!(await removeSummonable(host, workspace, ref))) {
    throw new HostError(
      'SUMMON_NOT_REMOVABLE',
      `无法删除「${ref.id}」。它可能已被移除，或属于随应用提供的内置资产。请返回目录刷新后，只删除自行安装或创建的内容。`,
    );
  }
  return { ...ref, removed: true, restartRequired: false };
}

async function currentSummon(
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{ summoned: SummonRef | null }> {
  const summoned = await readSessionSummon(workspace, requiredString(params, 'sessionId'));
  return { summoned: summoned ?? null };
}

/** 选中即校验（不存在、提供方不在运行一律拒），再落会话状态；下一轮装配生效。 */
async function selectSummon(
  host: ToposHost,
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{ summoned: SummonRef }> {
  const sessionId = requiredString(params, 'sessionId');
  const ref = refOf(params);
  await applySummon(host, workspace, sessionId, ref);
  return { summoned: ref };
}
