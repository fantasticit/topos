import { ControlError, requiredString, asRecord } from '@topos/core/plugin-control';
import { scopedDocuments, type PluginControlContext } from '@topos/plugin-node-api';
import { automationStoreFor } from './host-state.js';
import { taskFrom, invalidTask } from '../task-doc.js';
export const CONFIGURATION_METHODS = [
  'automation.template.list',
  'automation.template.save',
  'automation.template.instantiate',
  'automation.webhook-draft.read',
  'automation.webhook-draft.save',
] as const;
interface Config {
  kind: 'template' | 'webhook';
  workspaceId: string;
  value: Record<string, unknown>;
}
export async function configurationControl(
  c: PluginControlContext,
  method: string,
  p: Record<string, unknown>,
) {
  const workspaceId = requiredString(p, 'workspaceId');
  if (c.workspace === undefined) {
    throw new ControlError('WORKSPACE_UNAVAILABLE', '工作区不可访问，请重新选择。');
  }
  await c.workspace.rootOf(workspaceId);
  const store = scopedDocuments<Config>(c, 'automation-configuration');
  if (method === 'automation.template.list') {
    return (await store.list()).filter(
      (x) => x.document.value.kind === 'template' && x.document.value.workspaceId === workspaceId,
    );
  }
  const id = requiredString(p, 'id');
  const key = (method.startsWith('automation.template.') ? 'template-' : 'webhook-') + id;
  const record = await store.read(key);
  if (record !== null && record.value.workspaceId !== workspaceId) {
    throw new ControlError('ACCESS_DENIED', '配置不属于当前工作区。');
  }
  if (method === 'automation.webhook-draft.read') {
    return { state: 'unconnected', document: record, endpoint: null };
  }
  if (method === 'automation.webhook-draft.save') {
    if (
      p.enabled === true ||
      !Array.isArray(p.events) ||
      p.events.length > 50 ||
      p.events.some((x) => typeof x !== 'string' || x.length > 200)
    ) {
      throw new ControlError('INVALID_PARAMS', '事件触发尚未连接，只能保存有效的本机筛选草稿。');
    }
    return {
      state: 'unconnected',
      ...(await store.write(key, Number(p.expectedRevision), {
        kind: 'webhook',
        workspaceId,
        value: { events: p.events },
      })),
    };
  }
  if (method === 'automation.template.save') {
    const raw = asRecord(p.task, 'task');
    const task = taskFrom(
      id,
      { ...raw, workspaceId, enabled: false },
      { fail: invalidTask(id), defaultTimeZone: 'UTC' },
    );
    return store.write(key, Number(p.expectedRevision), {
      kind: 'template',
      workspaceId,
      value: task as unknown as Record<string, unknown>,
    });
  }
  if (record === null || c.runtime === undefined || c.userId === undefined) {
    throw new ControlError('NOT_FOUND', '本机模板不存在，请重新选择。');
  }
  if (record.revision !== p.expectedRevision) {
    throw new ControlError('REVISION_CONFLICT', '模板已变化，请重新读取后创建。');
  }
  const taskId = requiredString(p, 'taskId');
  const task = taskFrom(
    taskId,
    { ...record.value.value, workspaceId, enabled: false },
    { fail: invalidTask(taskId), defaultTimeZone: 'UTC' },
  );
  const created = await automationStoreFor({ process: c.runtime, userId: c.userId }).createTask(
    task,
  );
  if (created === null) {
    throw new ControlError('ALREADY_EXISTS', '自动化标识已存在，请选择新名称。');
  }
  return { task: created };
}
