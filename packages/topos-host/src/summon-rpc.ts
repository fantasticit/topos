/**
 * **控制面的召唤四条**（`topos-expert-market` D4 / 第 8 步）。
 *
 * 界面要的四件事，一条一件：列出可召唤的 / 召唤一个 / 取消召唤 / 读当前带着谁。
 *
 * ## 为什么不是 mention
 *
 * `/` 里今天已经有 `SlashPickKind = 'skill' | 'expert' | 'team'`，而选中专家走的是
 * `placeMention`——**插一段 `@expert{x}` 文本**。`AppComposer.tsx` 把这条界线写死过：
 *
 * > 技能与专家选中后插一段 `@skill{x}` 文本，模型可看可不看；团队是一次真的状态变更……
 * > 顺手把它改成 mention 的效果是「用户选了团队，界面上有个漂亮的芯片，
 * > 而运行时一切照旧」，且不报错。
 *
 * 召唤和团队同类：它决定这一轮**装不装那份人格**、**进不进那几份技能**，两样都在
 * `createAgent` 那一刻定死。因此它必须是控制面上的一次状态变更。
 *
 * **代价如实记**：加了这四条之后，`/expert` 会有两种含义（插 mention / 真召唤）。
 * 留着就是同一个入口两种行为，撤掉就是一次行为变更——**那是界面那一刀的事**，
 * 本轮只做到控制面为止，但这个选择必须有人做。
 *
 * ## 为什么另起四条，而不是给 `team.*` 加参数
 *
 * `team.current` 今天回 `{ name }`，界面按它画芯片。让它多回一个专家名，最省事的
 * 落法是把专家名塞进 `name`——于是旧界面会拿那个名字去 `team.read`，画出一张
 * 打不开的卡。两批方法并存，旧的那批语义一个字没变。
 */
import type { WorkspaceContext } from '@topos/core';
import { SUMMON_KINDS, type SummonKind } from '@topos/core/protocol';
import path from 'node:path';

import { failWorkspace, HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { optionalString, requiredString } from './json-rpc.js';
import { readSessionSummon } from './session-team.js';
import { readSummonAvatar, readWorkspaceAvatar } from './summon-avatar.js';
import { applySummon, assertSummonCapable, assertSummonable, listSummonable } from './summon.js';
import { assertSummonRuntime } from './summon-external-runtime.js';
import { removeManagedDirectory } from './asset-remove-rpc.js';
import { removeKernelPlugin } from './kernel-trust.js';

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
    return currentSummon(host, workspace, params);
  }
  if (method === 'summon.remove') {
    return removeSummon(host, workspace, params);
  }
  if (method === 'summon.avatar') {
    /*
     * **按需单取，不随 `summon.list` 一起发**（整段理由在 `summon-avatar.ts` 的
     * 文件头上）：那 41 张头像 base64 之后约 13 MB，而清单每开一次选择器就调一遍。
     */
    /*
     * **分叉的判据是「给没给 `id`」**，不是「给没给 `workspaceId`」：后者几乎每条
     * 方法都带着（这个函数开头就先解析它），拿它当开关会让随仓那一路在界面
     * 顺手多传一个工作区时悄悄改道。`id` 说的是"包里那一位"，它在也只在包那一路出现。
     */
    const packageId = optionalString(params, 'id');
    return packageId === undefined
      ? readWorkspaceAvatar(host, workspace, requiredString(params, 'path'))
      : readSummonAvatar(host, packageId, requiredString(params, 'path'));
  }
  if (method === 'summon.clear') {
    await applySummon(host, workspace, requiredString(params, 'sessionId'), undefined);
    /*
     * **`{ summoned: null }` 而不是空对象**：界面据这一份把芯片撤掉，而"这个字段
     * 没有"与"值是空"在 JSON 里是同一种形态——分不开的话，一次网络层的字段丢失
     * 会被画成"取消成功"。
     */
    return { summoned: null };
  }
  return selectSummon(host, workspace, params);
}

async function removeSummon(
  host: ToposHost,
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{ id: string; kind: SummonKind; removed: true; restartRequired: boolean }> {
  const kind = kindOf(params);
  const id = requiredString(params, 'id');
  const catalog = await listSummonable(host, workspace);
  const bucket = kind === 'expert' ? catalog.experts : catalog.teams;
  const listing = bucket.find((one) => one.id === id);
  if (listing === undefined || listing.removable !== true) {
    throw new HostError(
      'SUMMON_NOT_REMOVABLE',
      `无法删除${kind === 'expert' ? 'Agent' : 'Agent 小队'} ${id}。它可能已被移除，或属于随应用提供的内置资产。请返回目录刷新后，只删除自行安装或创建的内容。`,
    );
  }
  if (listing.source === 'package') {
    if (listing.providerId === undefined) {
      throw new HostError('CONTRACT', `${id} 没有可用于卸载的插件提供方。`);
    }
    const result = await removeKernelPlugin(host, listing.providerId);
    return { id, kind, removed: true, restartRequired: result.restartRequired };
  }
  await removeManagedDirectory(
    workspace.scope.paths.teams,
    path.join(workspace.scope.paths.teams, listing.id),
  );
  return { id, kind, removed: true, restartRequired: false };
}

/**
 * 这一段带着谁。**`null` 是一种回答**，不是"没答上来"。
 *
 * 它与 `team.current` 的区别只在能不能说出「带着一位专家」：两条方法读的是同一个
 * 字段（互斥落在那一个字段上），因此两者**不可能给出互相矛盾的答案**。
 */
async function currentSummon(
  host: ToposHost,
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{ summoned: { kind: SummonKind; id: string } | null }> {
  const summoned = await readSessionSummon(
    workspace,
    requiredString(params, 'sessionId'),
    host.env,
  );
  return { summoned: summoned === undefined ? null : { kind: summoned.kind, id: summoned.id } };
}

/**
 * 召唤一个。**不存在的当场拒**（`assertSummonable`），理由与 `team.select` 一字不差：
 * 静默退回"不带"会让用户以为自己带着那位专家，而模型收到的是宿主的人格。
 */
async function selectSummon(
  host: ToposHost,
  workspace: WorkspaceContext,
  params: Record<string, unknown>,
): Promise<{ summoned: { kind: SummonKind; id: string } }> {
  const sessionId = requiredString(params, 'sessionId');
  const ref = { kind: kindOf(params), id: requiredString(params, 'id') };
  await assertSummonable(host, workspace, ref);
  /*
   * **在不在**与**带上了能不能干活**是两问，分开抛两个码：合成一条的话，用户看到
   * 「没有这个专家团」而其实它就在清单里，下一步会被引到完全错的方向去。
   */
  await assertSummonCapable(host, ref);
  /*
   * **外部运行方式的那一位，运行时没配好就当场拒**（`summon-external-runtime.ts`）。
   *
   * 与上面两问同一条理由、第三个问题：「在不在」「带上了能不能干活」「交给谁去干」
   * 是三件事。这一问放行之后 `applySummon` 才会真的把会话绑过去——落了盘再抛的话，
   * 这条会话会停在一个界面上挂着芯片、而每一句都报错的状态上。
   */
  await assertSummonRuntime(host, workspace, ref);
  await applySummon(host, workspace, sessionId, ref);
  return { summoned: ref };
}

/**
 * `kind` 是必填，**没有缺省**。
 *
 * 缺省成 `'expert'` 的话，一个漏填这个字段的客户端会去召唤一个同名的专家，而两栏
 * 里真的可以有同名的东西（一个 `TEAM.md` 团队和一个专家包重名不违反任何约束）。
 */
function kindOf(params: Record<string, unknown>): SummonKind {
  const value = requiredString(params, 'kind');
  if (!(SUMMON_KINDS as readonly string[]).includes(value)) {
    throw new HostError('INVALID_PARAMS', `kind 只能是 ${SUMMON_KINDS.join(' / ')} 之一。`, {
      rpcCode: -32602,
    });
  }
  return value as SummonKind;
}
