import { asRecord, requiredBoolean, requiredString, optionalString } from '../json-rpc.js';
import type { ToposHost } from '../host.js';
import { connectorManagerFor, connectorServicesEnabled } from './wiring.js';
import { assistantStore } from '@topos/plugin-assistant-channels';

export const CONNECTOR_METHODS = [
  'connector.list',
  'connector.auth.begin',
  'connector.auth.status',
  'connector.auth.cancel',
  'connector.configure',
  'connector.update',
  'connector.remove',
  'connector.test-send',
  'connector.retry',
] as const;
export async function handleConnector(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const manager = connectorManagerFor(host);
  if (method === 'connector.list') {
    return { ...(await manager.list()), workspaces: await host.listWorkspaces() };
  }
  assertConnectorServicesEnabled(host);
  if (method === 'connector.auth.begin') {
    const raw = params.credential === undefined ? {} : asRecord(params.credential, '凭据');
    const provider = requiredString(params, 'provider');
    const definition = (await manager.list()).catalog.find((one) => one.id === provider);
    if (definition === undefined) {
      throw new Error('此连接器当前不可用，请刷新后重试。');
    }
    const credential: Record<string, string> = {};
    for (const field of definition.setup?.credentialFields ?? []) {
      const value = raw[field.key];
      if (typeof value === 'string' && value.length <= 8_192) {
        credential[field.key] = value;
      }
    }
    return manager.begin(provider, credential, optionalString(params, 'connectionId'));
  }
  const id = requiredString(params, 'id');
  if (method === 'connector.auth.status') {
    return manager.poll(id, optionalString(params, 'code'));
  }
  if (method === 'connector.auth.cancel') {
    manager.cancel(id);
    return { cancelled: true };
  }
  if (method === 'connector.configure') {
    const draft = asRecord(params.draft, '连接配置');
    const assistantId = await applyAssistantRouting(host, draft);
    const workspaceId = requiredString(draft, 'workspaceId');
    await host.workspaceOf(workspaceId);
    const modelProfileId = optionalString(draft, 'modelProfileId');
    await host.requireModel(modelProfileId);
    const sandboxMode = sandboxModeOf(draft);
    await manager.configure(
      id,
      {
        name: requiredString(draft, 'name'),
        ...(assistantId === undefined ? {} : { assistantId }),
        workspaceId,
        sandboxMode,
        receive: requiredBoolean(draft, 'receive'),
        send: requiredBoolean(draft, 'send'),
        allowedSenders: strings(draft.allowedSenders),
        allowedGroups: strings(draft.allowedGroups),
        ...(modelProfileId === undefined ? {} : { modelProfileId }),
      },
      params.revision === undefined ? undefined : revisionOf(params),
    );
  } else if (method === 'connector.update') {
    await manager.update(id, revisionOf(params), {
      receive: requiredBoolean(params, 'receive'),
      send: requiredBoolean(params, 'send'),
    });
  } else if (method === 'connector.remove') {
    await manager.remove(id, revisionOf(params));
  } else if (method === 'connector.retry') {
    await manager.retry(id, params.confirmed === true);
  } else if (method === 'connector.test-send') {
    await manager.engine.queueDelivery(
      requiredString(params, 'bindingId'),
      '连接测试消息。您已在桌面端发起本次发送。',
      `test:${id}`,
    );
    await manager.engine.flush();
  } else {
    throw new Error('无法识别连接器操作，请更新应用后重试。');
  }
  return manager.list();
}
function assertConnectorServicesEnabled(host: ToposHost): void {
  if (!connectorServicesEnabled(host)) {
    throw new Error('连接器功能已停用，请先在插件页面启用连接器。');
  }
}
function strings(raw: unknown): string[] {
  if (
    !Array.isArray(raw) ||
    raw.length > 100 ||
    raw.some((one) => typeof one !== 'string' || one.trim() === '' || one.length > 200)
  ) {
    throw new Error('成员或群标识格式无效，请检查后重试。');
  }
  return [...new Set(raw as string[])];
}
function sandboxModeOf(draft: Record<string, unknown>): 'read-only' | 'workspace-write' {
  const sandboxMode = draft.sandboxMode ?? 'workspace-write';
  if (sandboxMode !== 'read-only' && sandboxMode !== 'workspace-write') {
    throw new Error('请选择只读或工作区写入权限。');
  }
  return sandboxMode;
}
function revisionOf(params: Record<string, unknown>): number {
  if (!Number.isSafeInteger(params.revision) || Number(params.revision) < 1) {
    throw new Error('连接版本无效，请刷新后重试。');
  }
  return Number(params.revision);
}

async function applyAssistantRouting(host: ToposHost, draft: Record<string, unknown>) {
  const assistantId = optionalString(draft, 'assistantId');
  if (assistantId === undefined) {
    return undefined;
  }
  const profile = (await assistantStore(host.process.docs, host.userId).list()).find(
    (one) => one.id === assistantId,
  );
  if (profile === undefined) {
    throw new Error('请选择可用的助理。');
  }
  draft.workspaceId = profile.workspaceId;
  draft.sandboxMode = profile.sandboxMode;
  draft.modelProfileId = profile.modelProfileId;
  return assistantId;
}
