/**
 * **召唤那四条控制面方法**（`summon.list` / `summon.current` / `summon.select` /
 * `summon.clear`，`topos-expert-market` D4 第 8 步）。
 *
 * ## 为什么不与 `team.*` 合成一份
 *
 * 宿主那侧已经答过一次（`summon-rpc.ts`）：`team.current` 今天回 `{ name }`，让它多回
 * 一个专家名的最省事落法是把专家名塞进 `name`，于是旧界面会拿那个名字去 `team.read`，
 * 画出一张打不开的卡。界面这侧照抄那条裁决——两批方法并存，旧的那批语义一个字没变。
 *
 * ## 失败一律往上抛
 *
 * 与 `listTeamOptions` 同一条，那条注释是用三次实测换来的：`catch { return [] }` 让
 * 一次失败与「这台机器上一个都没装」在屏幕上完全同形，而两者的下一步毫无关系。
 * 该怎么收场是调用方的事（`use-summon.ts` 接了 `onError`），这一层只负责说实话。
 */
import type { SummonKind, SummonRef } from '@topos/core/protocol';

import type { HostBridge } from './host-bridge.js';
import { asSummonCatalog, type SummonCatalog } from './summon-catalog.js';

const KINDS: readonly SummonKind[] = ['expert', 'team'];

interface SessionScope {
  readonly sessionId: string;
  readonly workspaceId: string;
}

function scopeParams(scope: SessionScope): Record<string, unknown> {
  return {
    sessionId: scope.sessionId,
    ...(scope.workspaceId === '' ? {} : { workspaceId: scope.workspaceId }),
  };
}

/**
 * 召唤得动的全部。**每次打开选择器都重新取**，与团队那一路同一条理由：模型可以在
 * 会话中途装上一个新的专家包，而一份开场缓存里没有它。
 */
export async function listSummonable(
  bridge: HostBridge,
  scope: { readonly workspaceId: string },
): Promise<SummonCatalog> {
  return asSummonCatalog(
    await bridge.call(
      'summon.list',
      scope.workspaceId === '' ? {} : { workspaceId: scope.workspaceId },
    ),
  );
}

/**
 * 这一段带着谁。`null` 是一种回答，不是「没答上来」。
 *
 * **认不出的 `kind` 当成没带**：猜一个的后果是界面上挂着一枚指向别人的芯片，
 * 而点开它去换人时发的是一个宿主不认的 `kind`。
 */
export async function currentSummon(
  bridge: HostBridge,
  scope: SessionScope,
): Promise<SummonRef | null> {
  const reply = await bridge.call('summon.current', scopeParams(scope));
  const summoned = (reply as { summoned?: unknown } | null)?.summoned;
  if (typeof summoned !== 'object' || summoned === null) {
    return null;
  }
  const { kind, id } = summoned as { kind?: unknown; id?: unknown };
  if (typeof id !== 'string' || id === '' || !KINDS.includes(kind as SummonKind)) {
    return null;
  }
  return { kind: kind as SummonKind, id };
}

/**
 * 召唤一位。**`kind` 与 `id` 一起发**——宿主那边没有缺省值（同名的专家与团真的
 * 可以并存），漏一个当场被拒。
 */
export async function selectSummon(
  bridge: HostBridge,
  input: SessionScope & { readonly ref: SummonRef },
): Promise<void> {
  await bridge.call('summon.select', {
    ...scopeParams(input),
    kind: input.ref.kind,
    id: input.ref.id,
  });
}

/**
 * 取消召唤。**另一条方法，不是 `select` 一个空 id**：宿主那边 `id` 是必填，
 * 空串会被当成点名了一个不存在的包而抛 `SUMMON_NOT_FOUND`。
 */
export async function clearSummon(bridge: HostBridge, scope: SessionScope): Promise<void> {
  await bridge.call('summon.clear', scopeParams(scope));
}

/** 删除目录中的第三方专家/专家团，或当前工作区创建的专家团。 */
export async function removeSummon(
  bridge: HostBridge,
  workspaceId: string,
  ref: SummonRef,
): Promise<void> {
  await bridge.call('summon.remove', {
    kind: ref.kind,
    id: ref.id,
    ...(workspaceId === '' ? {} : { workspaceId }),
  });
}

/**
 * 会话是在第一次发送时才建出来的，而「这次带谁」是在那之前选的。会话一出现就把它
 * 落下去——**不落的话，用户选了而运行时一切照旧，且没有任何一处报错。**
 *
 * 三态与团队那一路一字不差：`undefined` = 没选过（一个字都不发）、`null` = 显式取消
 * （要落，它得压过会话上次带着的那位）、一个引用 = 召唤他。
 */
export async function flushPendingSummon(input: {
  readonly bridge: HostBridge | undefined;
  readonly workspaceId: string;
  readonly sessionId: string | null;
  readonly chosen: SummonRef | null | undefined;
}): Promise<void> {
  const { bridge, sessionId, chosen } = input;
  if (bridge === undefined || sessionId === null || chosen === undefined) {
    return;
  }
  const scope = { sessionId, workspaceId: input.workspaceId };
  if (chosen === null) {
    await clearSummon(bridge, scope);
    return;
  }
  await selectSummon(bridge, { ...scope, ref: chosen });
}
