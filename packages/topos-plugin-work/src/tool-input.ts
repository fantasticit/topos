/**
 * **模型给的那份 JSON → 一次工作项操作。** 入参翻译这一条线，从 `tools.ts` 里分出来。
 *
 * 分家是行数逼出来的，但这条线本来就该在：`tools.ts` 剩下的部分是工具的**定义**
 * （名字、说明、入参表）与**执行体**（过闸、落盘、把结果翻成回话），而这里只做一件事
 * ——把一份不可信的 `unknown` 读成结构化的操作，读不出来就给一段模型据此改得对的话。
 *
 * 贯穿本模块的一条规矩：**写坏了就当场拒，绝不做静默过滤**。把非法值悄悄剔掉得到的是
 * 一次"成功"的调用加上一个谁都没要求的结果，而从工具到存储没有任何一处会报错。
 */
import {
  BLOCK_REASON_KINDS,
  WORK_STATUSES,
  type BlockReason,
  type WorkId,
  type WorkOperation,
  type WorkStatus,
} from './types.js';

import type { ToolResult } from '@topos/core';
import { fieldOf, stringField, toolFailure } from '@topos/core/extension';

export function enumField<T extends string>(
  input: unknown,
  key: string,
  allowed: readonly T[],
): T | undefined | null {
  const raw = stringField(input, key);
  if (raw === undefined) {
    return undefined;
  }
  return (allowed as readonly string[]).includes(raw) ? (raw as T) : null;
}

/**
 * 受阻原因的入参形态是 `kind:标识`。
 *
 * 扁成一个字符串而不是嵌套对象：工具入参的模式只声明到字段这一层，嵌套对象在多数端点上
 * 会被模型填成各种形状。**但落进存储的仍然是结构化数据**——扁平的只是这一次传参，
 * 自动恢复要用的那个标识一个字都没丢。
 */
export function parseBlockReason(raw: string): BlockReason | undefined {
  const separator = raw.indexOf(':');
  const kind = separator === -1 ? raw : raw.slice(0, separator);
  const ref = separator === -1 ? '' : raw.slice(separator + 1).trim();
  if (ref === '') {
    return undefined;
  }
  switch (kind) {
    case 'awaiting-user':
      return { kind, requestId: ref };
    case 'awaiting-dependency':
      return { kind, workId: ref };
    case 'awaiting-approval':
      return { kind, approvalId: ref };
    case 'awaiting-quota':
      return { kind, resource: ref };
    default:
      return undefined;
  }
}

/**
 * 前置标识表。`undefined` = 没有声明，`null` = 这次入参写坏了。
 *
 * **写坏了就当场拒，绝不做静默过滤**：把非字符串或空串悄悄剔掉，得到的是一条
 * 模型以为在等、实际谁都不等的项——它会被立刻派出去做一件输入还不存在的活，
 * 而从工具到存储没有任何一处会报错。空表与不写是同一件事（`depends.ts` 对空表也是
 * 一条都不判），因此不落一个空数组上去。
 *
 * **`null` 不算"写坏了"，它与不给同义**——与 `tools.ts` 的 `reopenFlagOf`、
 * `@topos/plugin-artifact` 的 `appendFlagOf` 同一条判据：端点会把没填的字段补成 `null`
 * （见下面 `parentIdOf` 那段列的三种端点行为），而**模型删不掉它**。判成写坏的话，
 * 一个补 `null` 的端点会让每一次没声明前置的建项都被拒，而模型照着说明填了、
 * 也看不出该改哪儿——一件调用了必然失败的工具。
 */
export function dependsOnOf(input: unknown): readonly WorkId[] | undefined | null {
  const raw = fieldOf(input, 'dependsOn');
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    return null;
  }
  const ids = raw.filter((one): one is string => typeof one === 'string' && one.trim() !== '');
  if (ids.length !== raw.length) {
    return null;
  }
  return ids.length === 0 ? undefined : ids;
}

/**
 * `parentId` 那一格的三态，从**一个字符串字段**里读出来。
 *
 * `undefined`（不给）= 这次不动层级；`''`（空串）= 挪回根层；标识 = 挪到它下面。
 *
 * **空串承担"挪回根层"是刻意的**：这一格在入参表里声明成 `string`，而 JSON 里往一个
 * 字符串字段传 `null` 在各家端点上会被填成各种形状（有的原样给、有的变成 `"null"`
 * 这个词、有的干脆丢掉这一格）。空名字本来就不是一个合法的父项标识，让它承载"没有
 * 父项"既不与任何真实取值冲突，也只需要模型记住一句话。翻译成操作层那个 `null` 在这里
 * 一次完成——树那一层收到的仍然是清清楚楚的三态。
 */
function parentIdOf(input: unknown): WorkId | null | undefined {
  const raw = stringField(input, 'parentId');
  if (raw === undefined) {
    return undefined;
  }
  // **判空与取值用同一份**：只在判空时 `trim` 的话，`parentId: " phase "` 会一路走到
  // 树那一层再报 `parent-missing`——一条模型看不出哪里错了的拒绝。
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

export type PatchOutcome =
  | { readonly kind: 'patch'; readonly patch: WorkOperation }
  | { readonly kind: 'rejected'; readonly result: ToolResult };

/**
 * 普通更新那一路的入参 → 一次 `update` 操作。
 *
 * **给了才放进 patch**：不给的键一律不出现，因为树那一层靠"键在不在"区分"这次不改"
 * 与"改成空"（`tree.ts` 的 `patchOf`）。塞一个 `undefined` 进去等于说"改成空"。
 */
export function updatePatchOf(id: WorkId, input: unknown): PatchOutcome {
  const status = enumField<WorkStatus>(input, 'status', WORK_STATUSES);
  if (status === null) {
    return {
      kind: 'rejected',
      result: toolFailure('invalid-input', `status 只能是 ${WORK_STATUSES.join(' / ')}。`),
    };
  }
  const rawReason = stringField(input, 'blockReason');
  const blockReason = rawReason === undefined ? undefined : parseBlockReason(rawReason);
  if (rawReason !== undefined && blockReason === undefined) {
    return {
      kind: 'rejected',
      result: toolFailure(
        'invalid-input',
        `blockReason 写成 <种类>:<标识>，种类只有 ${BLOCK_REASON_KINDS.join(' / ')}，标识不能为空。`,
      ),
    };
  }
  const parallelChildren = fieldOf(input, 'parallelChildren');
  const hold = fieldOf(input, 'hold');
  const title = stringField(input, 'title');
  const detail = stringField(input, 'detail');
  const parentId = parentIdOf(input);
  return {
    kind: 'patch',
    patch: {
      kind: 'update',
      id,
      ...(status === undefined ? {} : { status }),
      ...(title === undefined ? {} : { title }),
      ...(detail === undefined ? {} : { detail }),
      ...(parentId === undefined ? {} : { parentId }),
      /*
       * **只认真正的布尔。** `'false'` 这个字符串是个真值——照 `!== undefined` 收下的话，
       * 一次"关掉并行"的调用会被读成"打开并行"，而那正是模型最容易填错的形状之一。
       */
      ...(typeof parallelChildren === 'boolean' ? { parallelChildren } : {}),
      // 同上一条判据：`'false'` 这个字符串是个真值，照 `!== undefined` 收下的话，
      // 一次"放下来"的调用会被读成"压住"——而这一格的两种取值代价并不对称。
      ...(typeof hold === 'boolean' ? { hold } : {}),
      ...(blockReason === undefined ? {} : { blockReason }),
    },
  };
}
