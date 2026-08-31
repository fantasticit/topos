/**
 * 能力块的控制面：**列出来、拨一下**。
 *
 * ## 为什么不并进 `plugin.kernel.*`
 *
 * 两者同进程、同信任级，但**那两下不是同一种动作**：这里拨一块是一档可来回拨的偏好
 * （缺省全开，下次运行生效，拨错了拨回来就是）；那边批一个插件是一次**不可逆**的
 * 授信（缺省不加载，点头即 `import`，而 ESM 没有卸载）。而且**可审计的对象只有那边
 * 有**——能力块编译期就链接进来了，"看它声明要什么"在这里没有对象。
 * 并成一条方法就要让每个客户端在同一张表里记住哪一半是哪种语义，而那正是本仓
 * 反复吃亏的「同一件事两份语义」。
 *
 * ## 回执给整张表
 *
 * 因为拨一块会带着别的块一起变（`work` 是三块的地基）。只回被点的那一行，界面上
 * 另外三块要等到下一次刷新才跟上，而在那之前用户看到的是一份自相矛盾的表。
 *
 * ## 判定一个字都不在这里
 *
 * 谁压过谁、谁带着谁一起关，唯一的答案在 `host-capabilities.ts`；落盘在
 * `capability-state.ts`。本模块只把两者接起来，并把"拨不动"翻成一条**说得出理由**
 * 的错误——静默无视的形态是用户点一下、开关弹回去、没有任何地方说为什么。
 */
import { selectModelBinding } from '@topos/core';

import {
  capabilityBlocksOf,
  capabilityStatesOf,
  type CapabilityBlock,
  type CapabilityState,
} from './host-capabilities.js';
import { readDisabledCapabilities, writeDisabledCapabilities } from './capability-state.js';
import { HostError } from './errors.js';
import { readModelDoc, writeModelDoc } from './model-doc.js';
import type { ToposHost } from './host.js';
import { ensureBuiltinKernelPlugins, kernelPluginCapabilitiesOf } from './kernel-plugins.js';

/** 线上那一行。`CapabilityState` 原样发出去即可——它每一档都已经带着理由。 */
export type CapabilityRow = CapabilityState;

async function statesOf(host: ToposHost): Promise<readonly CapabilityState[]> {
  return capabilityStatesOf({
    env: host.env,
    disabled: await readDisabledCapabilities(host.process.docs),
    plugins: kernelPluginCapabilitiesOf(host),
    /*
     * **模型指派表原样递下去**，判定一个字都不在这里（那是 `host-capabilities.ts`
     * 的独家职责）。这一层只把两份事实接起来。
     *
     * 一块能力可以被两件事拿走：开关拨到关，或者没指派模型。两件事在界面上必须
     * 分得开——那正是这张表要送过去的原因，一个「配好了没有」的布尔说不出「选的是
     * 哪一个档案」，而卡片上那个下拉要显示它。
     */
    modelBindings: (await readModelDoc(host.process.docs)).bindings,
  });
}

/**
 * 给一块能力指派（或取消指派）模型档案。
 *
 * **键必须属于这一块**：不校验的话，任何客户端都能往绑定表里写任意键——那张表是
 * `ModelProfileDoc` 的一部分，脏键会一直留在用户的 `config.json` 里，而没有任何一处
 * 会清它。
 *
 * `profileId` 不给即**取消指派**，与「指派一个不存在的档案」是两件事：后者当场报错，
 * 不许悄悄写进去——写进去之后卡片上显示「已配置」，而第一次用它才报「没有这个档案」。
 */
async function setModelBinding(
  host: ToposHost,
  block: CapabilityBlock,
  params: Record<string, unknown>,
): Promise<unknown> {
  const key = typeof params.key === 'string' ? params.key : '';
  if (block.models?.some((slot) => slot.key === key) !== true) {
    throw new HostError(
      'CAPABILITY_MODEL_SLOT_NOT_FOUND',
      `「${block.packageName}」没有名为 ${key} 的模型设置项，无法保存。请将应用更新到最新版本后重试。`,
      { rpcCode: -32602 },
    );
  }
  const profileId = typeof params.profileId === 'string' ? params.profileId : null;
  const next = selectModelBinding(await readModelDoc(host.process.docs), key, profileId);
  if (next === null) {
    throw new HostError(
      'MODEL_NOT_FOUND',
      `模型档案 ${String(profileId)} 不存在，无法指定。` +
        '它可能已被删除。请在「设置 → 模型」中确认该档案，或另选一个。',
      { rpcCode: -32602 },
    );
  }
  await writeModelDoc(host.process.docs, next);
  return statesOf(host);
}

export async function handleCapability(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  await ensureBuiltinKernelPlugins(host);
  if (method === 'capability.list') {
    return statesOf(host);
  }
  const id = typeof params.id === 'string' ? params.id : '';
  const block = capabilityBlocksOf(kernelPluginCapabilitiesOf(host)).find((one) => one.id === id);
  if (block === undefined) {
    throw new HostError(
      'CAPABILITY_NOT_FOUND',
      `当前版本不认识名为 ${id} 的能力，无法更改它的启用状态。请将应用更新到最新版本后重试。`,
      { rpcCode: -32602 },
    );
  }
  /*
   * **指派模型不走下面那三道闸。** 那三道（钉死 / 环境变量锁定 / 依赖没开）问的是
   * 「这一格能不能拨」，而指派模型问的是「它要用哪个模型」——一块钉死的能力照样要
   * 配模型，一块被环境变量锁开的也是。混成一条路的话，用户会遇到「开关拨不动，
   * 于是模型也配不了」。
   */
  if (method === 'capability.set-model') {
    return setModelBinding(host, block, params);
  }
  if (block.pinned !== undefined) {
    throw new HostError(
      'CAPABILITY_PINNED',
      `${block.packageName} 是必备能力，无法停用：${block.pinned}`,
    );
  }
  if (block.envKey !== undefined && host.env[block.envKey] !== undefined) {
    throw new HostError(
      'CAPABILITY_LOCKED',
      `${block.packageName} 由环境变量 ${block.envKey} 控制，无法在界面中更改。` +
        '如需更改，请修改该环境变量后重启应用。',
    );
  }
  const disabled = new Set(await readDisabledCapabilities(host.process.docs));
  if (params.enabled === true) {
    disabled.delete(id);
  } else {
    disabled.add(id);
  }
  await writeDisabledCapabilities(host.process.docs, disabled);
  return statesOf(host);
}
