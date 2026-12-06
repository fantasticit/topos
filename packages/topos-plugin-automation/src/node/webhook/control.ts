import { ControlError, requiredString } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import type { AutomationOwner } from '../host-context.js';
import { automationStoreFor, automationWebhookFor } from '../host-state.js';
import type { WebhookServerState } from './server.js';
import { isValidWebhookPort, webhookStore } from './store.js';

export const WEBHOOK_METHODS = [
  'automation.webhook.read',
  'automation.webhook.secret',
  'automation.webhook.reset-secret',
  'automation.webhook.settings.save',
] as const;

type ServerView = WebhookServerState | { readonly status: 'unavailable' };

function serverOf(owner: AutomationOwner): ServerView {
  return automationWebhookFor(owner)?.state() ?? { status: 'unavailable' };
}

async function webhookTask(owner: AutomationOwner, taskId: string) {
  const task = await automationStoreFor(owner).readTask(taskId);
  if (task === null || task.trigger.kind !== 'webhook') {
    throw new ControlError('AUTOMATION_TASK_NOT_FOUND', '该定时任务已不存在，请刷新列表。');
  }
  return task;
}

/** 任务保存、删除或设置改动后让监听跟上：有 Webhook 任务才占端口。 */
export async function reconfigureWebhook(owner: AutomationOwner): Promise<ServerView> {
  const service = automationWebhookFor(owner);
  return service === undefined ? { status: 'unavailable' } : service.reconfigure();
}

/**
 * Webhook 的控制方法。地址、调用记录与设置随 `read` 一起给；密钥只经 `secret` 单独取，
 * 界面默认掩码，点显示或复制时才取。
 */
export async function webhookControl(
  context: Pick<PluginControlContext, 'runtime' | 'userId'>,
  owner: AutomationOwner,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const store = webhookStore(context);
  if (method === 'automation.webhook.settings.save') {
    if (!isValidWebhookPort(params.port) || typeof params.lan !== 'boolean') {
      throw new ControlError('INVALID_PARAMS', '端口无效。');
    }
    const settings = await store.saveSettings({ port: params.port, lan: params.lan });
    return { settings, server: await reconfigureWebhook(owner) };
  }
  const taskId = requiredString(params, 'taskId');
  const task = await webhookTask(owner, taskId);
  if (method === 'automation.webhook.secret') {
    return { secret: await store.secret(taskId, true) };
  }
  if (method === 'automation.webhook.reset-secret') {
    await store.resetSecret(taskId);
    return { reset: true };
  }
  // 保存即生成：第一次读到一条已保存的 Webhook 任务时补齐密钥。
  await store.secret(taskId, true);
  return {
    taskId,
    enabled: task.enabled,
    settings: await store.settings(),
    server: serverOf(owner),
    activity: await store.activity(taskId),
  };
}
