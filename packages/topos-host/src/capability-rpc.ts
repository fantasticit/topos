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
import {
  CAPABILITY_BLOCKS,
  capabilityStatesOf,
  type CapabilityState,
} from './host-capabilities.js';
import { readDisabledCapabilities, writeDisabledCapabilities } from './capability-state.js';
import { HostError } from './errors.js';
import { readModelDoc } from './model-doc.js';
import type { ToposHost } from './host.js';

/** 线上那一行。`CapabilityState` 原样发出去即可——它每一档都已经带着理由。 */
export type CapabilityRow = CapabilityState;

/**
 * 已经配好了的那些块。**今天只有视觉这一块要回答这个问题**。
 *
 * 它的工具由模型档案决定（指定了视觉档案才有 `image_describe`，指定了生图档案才有
 * `image_generate`），而能力块开关只管"许不许用"。两件事都能让工具从模型手里消失，
 * 于是界面必须说得出这次是哪一个——那正是视觉此前被挡在这张表外的全部理由。
 *
 * **两格任一有值即算配过**：只配了看图的机器照样该显示"已生效"，它只是没有生图。
 * 更细的"哪一格配了"由「设置 → 模型」那一屏自己说，不必在这里再报一遍。
 */
async function configuredOf(host: ToposHost): Promise<ReadonlySet<string>> {
  const models = await readModelDoc(host.process.docs);
  // `null` 是"配过又取消了"，与"从没配过"（`undefined`）在这里是同一件事：都没有。
  const hasVision =
    (models.visionId ?? undefined) !== undefined || (models.imageGenId ?? undefined) !== undefined;
  return new Set(hasVision ? ['vision'] : []);
}

async function statesOf(host: ToposHost): Promise<readonly CapabilityState[]> {
  return capabilityStatesOf({
    env: host.env,
    disabled: await readDisabledCapabilities(host.process.docs),
    configured: await configuredOf(host),
  });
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
  const block = CAPABILITY_BLOCKS.find((one) => one.id === id);
  if (block === undefined) {
    throw new HostError('CAPABILITY_NOT_FOUND', `没有名为 ${id} 的能力块。`, { rpcCode: -32602 });
  }
  if (block.pinned !== undefined) {
    throw new HostError('CAPABILITY_PINNED', `${block.packageName} 停不掉：${block.pinned}`);
  }
  if (block.envKey !== undefined && host.env[block.envKey] !== undefined) {
    throw new HostError(
      'CAPABILITY_LOCKED',
      `${block.packageName} 这一档由环境变量 ${block.envKey} 决定，界面改不了它。`,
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
