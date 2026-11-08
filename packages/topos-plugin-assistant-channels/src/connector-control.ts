import type { AssistantProfile } from './assistant-store.js';
import type {
  Binding,
  Connection,
  ConnectorDefinition,
  Credential,
  DeliveryState,
} from './types.js';

export const CONNECTOR_CONTROL_METHODS = [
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

type ConnectionDraft = Omit<Connection, 'id' | 'provider' | 'revision' | 'health'>;

export interface ConnectorControlManager {
  list(): Promise<{
    readonly catalog: readonly ConnectorDefinition[];
    readonly connections: readonly Connection[];
    readonly bindings: readonly Binding[];
    readonly deliveries: readonly { readonly id: string; readonly state: DeliveryState }[];
  }>;
  begin(provider: string, credential: Credential, connectionId?: string): Promise<unknown>;
  poll(id: string, code?: string): Promise<unknown>;
  cancel(id: string): void;
  configure(id: string, draft: ConnectionDraft, revision?: number): Promise<unknown>;
  update(
    id: string,
    revision: number,
    patch: Pick<Connection, 'receive' | 'send'>,
  ): Promise<unknown>;
  remove(id: string, revision: number): Promise<unknown>;
  retry(id: string, confirmed: boolean): Promise<unknown>;
  queueDelivery(bindingId: string, text: string, deliveryId: string): Promise<unknown>;
  flush(): Promise<unknown>;
}

export interface ConnectorControlOptions {
  readonly manager: ConnectorControlManager;
  readonly assistants: { list(): Promise<readonly AssistantProfile[]> };
  readonly servicesEnabled: boolean | (() => boolean);
  listWorkspaces(): Promise<unknown>;
  requireWorkspace(workspaceId: string): Promise<unknown>;
  requireModel(modelProfileId: string | undefined): Promise<unknown>;
}

export async function handleConnectorControl(
  options: ConnectorControlOptions,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const { manager } = options;
  if (method === 'connector.list') {
    return { ...(await manager.list()), workspaces: await options.listWorkspaces() };
  }
  assertServicesEnabled(options.servicesEnabled);
  if (method === 'connector.auth.begin') {
    return beginAuthorization(manager, params);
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
    await configureConnection(options, id, params);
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
    await manager.queueDelivery(
      requiredString(params, 'bindingId'),
      '连接测试消息。您已在桌面端发起本次发送。',
      `test:${id}`,
    );
    await manager.flush();
  } else {
    throw new Error('无法识别连接器操作，请更新应用后重试。');
  }
  return manager.list();
}

async function beginAuthorization(
  manager: ConnectorControlManager,
  params: Record<string, unknown>,
): Promise<unknown> {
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

async function configureConnection(
  options: ConnectorControlOptions,
  id: string,
  params: Record<string, unknown>,
): Promise<void> {
  const draft = { ...asRecord(params.draft, '连接配置') };
  const assistantId = await applyAssistantRouting(options.assistants, draft);
  const workspaceId = requiredString(draft, 'workspaceId');
  await options.requireWorkspace(workspaceId);
  const modelProfileId = optionalString(draft, 'modelProfileId');
  await options.requireModel(modelProfileId);
  await options.manager.configure(
    id,
    {
      name: requiredString(draft, 'name'),
      ...(assistantId === undefined ? {} : { assistantId }),
      workspaceId,
      sandboxMode: sandboxModeOf(draft),
      receive: requiredBoolean(draft, 'receive'),
      send: requiredBoolean(draft, 'send'),
      allowedSenders: strings(draft.allowedSenders),
      allowedGroups: strings(draft.allowedGroups),
      ...(modelProfileId === undefined ? {} : { modelProfileId }),
    },
    params.revision === undefined ? undefined : revisionOf(params),
  );
}

async function applyAssistantRouting(
  assistants: ConnectorControlOptions['assistants'],
  draft: Record<string, unknown>,
): Promise<string | undefined> {
  const assistantId = optionalString(draft, 'assistantId');
  if (assistantId === undefined) {
    return undefined;
  }
  const profile = (await assistants.list()).find((one) => one.id === assistantId);
  if (profile === undefined) {
    throw new Error('请选择可用的助理。');
  }
  draft.workspaceId = profile.workspaceId;
  draft.sandboxMode = profile.sandboxMode;
  draft.modelProfileId = profile.modelProfileId;
  return assistantId;
}

function assertServicesEnabled(enabled: ConnectorControlOptions['servicesEnabled']): void {
  if (!(typeof enabled === 'function' ? enabled() : enabled)) {
    throw new Error('连接器功能已停用，请先在插件页面启用连接器。');
  }
}

function asRecord(value: unknown, name: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name}格式无效。`);
  }
  return value as Record<string, unknown>;
}

function requiredString(value: Record<string, unknown>, key: string): string {
  const field = value[key];
  if (typeof field !== 'string' || field.trim() === '') {
    throw new Error(`${key}不能为空。`);
  }
  return field;
}

function optionalString(value: Record<string, unknown>, key: string): string | undefined {
  const field = value[key];
  if (field === undefined) {
    return undefined;
  }
  if (typeof field !== 'string') {
    throw new Error(`${key}格式无效。`);
  }
  return field;
}

function requiredBoolean(value: Record<string, unknown>, key: string): boolean {
  const field = value[key];
  if (typeof field !== 'boolean') {
    throw new Error(`${key}格式无效。`);
  }
  return field;
}

function strings(raw: unknown): string[] {
  if (raw === undefined) {
    return [];
  }
  if (
    !Array.isArray(raw) ||
    raw.length > 100 ||
    raw.some((one) => typeof one !== 'string' || one.trim() === '' || one.length > 200)
  ) {
    throw new Error(
      '成员或群 ID 无效。请移除空白项，并检查名单最多 100 项、每个 ID 最多 200 个字符。',
    );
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
