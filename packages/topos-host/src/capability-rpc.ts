import { cancelConnectorSetups } from './mcp-connectors/state.js';
import { managedControl } from './connectors/managed-control.js';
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
import { boundModelProfile, selectModelBinding } from '@topos/core';

import {
  capabilityBlocksOf,
  capabilityStatesOf,
  type CapabilityBlock,
  type CapabilityState,
} from './host-capabilities.js';
import { readDisabledCapabilities, writeDisabledCapabilities } from './capability-state.js';
import { setConnectorServicesEnabled } from './connectors/wiring.js';
import { HostError } from './errors.js';
import { mutateModelDoc, readModelDoc } from './model-doc.js';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

/** 线上那一行。`CapabilityState` 原样发出去即可——它每一档都已经带着理由。 */
export type CapabilityRow = CapabilityState;

async function statesOf(host: ToposHost): Promise<readonly CapabilityState[]> {
  const doc = await readModelDoc(host.process.docs);
  const availableBindings = Object.fromEntries(
    Object.entries(doc.bindings).filter(([key]) => boundModelProfile(doc, key) !== undefined),
  );
  return capabilityStatesOf({
    blocks: capabilityBlocksOf(host),
    env: host.env,
    disabled: await readDisabledCapabilities(host.process.docs),
    /*
     * **只递下去运行时可解析的模型指派**。这一层把模型文档中的渠道、凭据与绑定解析成
     * “当前是否可用”这份事实；`host-capabilities.ts` 再据此统一计算各能力是否缺少配置。
     *
     * 一块能力可以被两件事拿走：开关拨到关，或者没指派模型。两件事在界面上必须
     * 分得开——那正是这张表要送过去的原因。缺失渠道或 Bearer 凭据的旧绑定在这里
     * 视为未指派，不能让卡片显示“已配置”，却到第一次调用时才失败。
     */
    modelBindings: availableBindings,
  });
}

async function syncPluginBackgroundServices(
  host: ToposHost,
  states: readonly CapabilityState[],
): Promise<void> {
  const enabled = new Set(states.filter((state) => state.enabled).map((state) => state.id));
  const pluginIds = new Set(
    pluginCatalogOf(host)
      .filter((entry) => enabled.has(entry.manifest.capability.key))
      .map((entry) => entry.manifest.id),
  );
  await host.setPluginBackgroundServicesEnabled(pluginIds);
}

/** 宿主开放监听前把持久 capability 偏好兑现到所有通用后台贡献。 */
export async function refreshPluginBackgroundServices(host: ToposHost): Promise<void> {
  await syncPluginBackgroundServices(host, await statesOf(host));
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
  const slot = block.models?.find((candidate) => candidate.key === key);
  if (slot === undefined) {
    throw new HostError(
      'CAPABILITY_MODEL_SLOT_NOT_FOUND',
      `「${block.packageName}」没有名为 ${key} 的模型设置项，无法保存。请将应用更新到最新版本后重试。`,
      { rpcCode: -32602 },
    );
  }
  const profileId = typeof params.profileId === 'string' ? params.profileId : null;
  await mutateModelDoc(host.process.docs, (doc) => {
    const next = selectModelBinding(doc, key, profileId, slot.requirements);
    if (next === null) {
      throw new HostError(
        'MODEL_INCOMPATIBLE',
        '该模型不存在、尚未配置所需凭据，或用途与模态不满足此功能。请检查渠道认证设置，或选择其他兼容模型。',
        { rpcCode: -32602 },
      );
    }
    return { doc: next, result: undefined };
  });
  return statesOf(host);
}

export async function handleCapability(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === 'capability.list') {
    return statesOf(host);
  }
  const id = typeof params.id === 'string' ? params.id : '';
  const block = capabilityBlocksOf(host).find((one) => one.id === id);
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
  const persist = async () => {
    if (id === 'mcp' && params.enabled !== true) {
      await cancelConnectorSetups(host);
    }
    await writeDisabledCapabilities(host.process.docs, disabled);
  };
  if (id === 'mcp') {
    await managedControl(host, persist);
  } else {
    await persist();
  }
  const states = await statesOf(host);
  await syncPluginBackgroundServices(host, states);
  if (id === 'connectors') {
    await setConnectorServicesEnabled(
      host,
      states.find((state) => state.id === 'connectors')?.enabled === true,
    );
  }
  return states;
}
