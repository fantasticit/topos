/**
 * 投递请求的登记入口：其它插件经插件间调用把「某次输入结束后把结果发往某个通道会话」
 * 交给本插件，**不再直接读写本插件的文档键空间**。键的拼法、记录形状与后续的发送、
 * 状态都只在这里与 `channel-runtime.ts` 里，调用方只给四个标识。
 */
import { createHash } from 'node:crypto';

import {
  controlContribution,
  userDataDocKey,
  type PluginControlContext,
} from '@topos/plugin-node-api';

export const DELIVERY_CONTROL_METHODS = ['delivery.register', 'delivery.cancel'] as const;

export interface PendingDeliveryRequest {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly bindingId: string;
  readonly inputId: string;
}

/** 某个用户的投递请求所在的文档前缀。 */
export function pendingDeliveryPrefix(userId: string): string {
  return userDataDocKey(userId, 'connectors', 'results');
}

/** 按输入 id 散列出的确定性请求键；登记与撤销必须落在同一个键。 */
export function pendingDeliveryKey(userId: string, inputId: string): string {
  const id = createHash('sha256').update(inputId).digest('hex');
  return userDataDocKey(userId, 'connectors', 'results', `${id}.json`);
}

function requiredString(params: Record<string, unknown>, name: string): string {
  const value = params[name];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`投递请求缺少有效的 ${name}。`);
  }
  return value;
}

function ownerOf(context: PluginControlContext) {
  if (context.runtime === undefined || context.userId === undefined) {
    throw new Error('当前宿主未提供消息通道所需的存储或用户身份，无法登记投递。');
  }
  return { docs: context.runtime.docs, userId: context.userId };
}

async function handleDeliveryControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const { docs, userId } = ownerOf(context);
  if (method === 'delivery.register') {
    const request: PendingDeliveryRequest = {
      sessionId: requiredString(params, 'sessionId'),
      workspaceId: requiredString(params, 'workspaceId'),
      bindingId: requiredString(params, 'bindingId'),
      inputId: requiredString(params, 'inputId'),
    };
    await docs.write(pendingDeliveryKey(userId, request.inputId), JSON.stringify(request));
    return { registered: true };
  }
  if (method === 'delivery.cancel') {
    await docs.delete(pendingDeliveryKey(userId, requiredString(params, 'inputId')));
    return { cancelled: true };
  }
  throw new Error('无法识别投递操作。');
}

export const deliveryControl = controlContribution(DELIVERY_CONTROL_METHODS, handleDeliveryControl);
