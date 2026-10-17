/**
 * 把「这次运行结束后把结果发往某个通道会话」交给消息通道插件。
 *
 * 登记与撤销都经插件间调用完成：消息通道的文档键空间、记录形状与发送、状态都归它自己，
 * 本插件只给四个标识。消息通道是**可选**依赖——没有调用端口或对方不可用时，带投递目标的
 * 任务在创建会话之前就明确失败，而不是在本地留一份没人读的记录。
 */
import type { PluginPeerAccess } from '@topos/plugin-node-api';
import { ControlError as HostError } from '@topos/core/plugin-control';

export const DELIVERY_PLUGIN_ID = '@topos/plugin-assistant-channels';
const REGISTER_METHOD = 'delivery.register';
const CANCEL_METHOD = 'delivery.cancel';

export interface PendingResult {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly bindingId: string;
  readonly inputId: string;
}

function unavailable(cause?: unknown): HostError {
  return new HostError(
    'AUTOMATION_DELIVERY_UNAVAILABLE',
    '该任务设置了消息通道投递，但消息通道当前不可用，本次运行已取消。请在「插件」中启用消息通道后重试，或移除该任务的投递目标。',
    { rpcCode: -32602, ...(cause === undefined ? {} : { cause }) },
  );
}

export async function registerAutomationDelivery(
  peers: PluginPeerAccess | undefined,
  result: PendingResult,
): Promise<void> {
  if (peers === undefined) {
    throw unavailable();
  }
  try {
    await peers.call(DELIVERY_PLUGIN_ID, REGISTER_METHOD, { ...result });
  } catch (error: unknown) {
    throw unavailable(error);
  }
}

/** 撤销是善后：失败不得盖住调用方正在抛出的原始错误。 */
export async function cancelAutomationDelivery(
  peers: PluginPeerAccess | undefined,
  inputId: string,
): Promise<void> {
  try {
    await peers?.call(DELIVERY_PLUGIN_ID, CANCEL_METHOD, { inputId });
  } catch {
    // 对方不可用时，登记只会停在对方那一侧且永远等不到结局，无需再处理。
  }
}
