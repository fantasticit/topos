import type { ConnectorAdapter, ConnectorAdapterContext, ConnectorDefinition } from './types.js';

/** 一个可由内核插件贡献的消息渠道。实例配置仍由连接器运行时持有。 */
export interface ConnectorProvider {
  readonly version: string;
  readonly definition: ConnectorDefinition;
  /** 每个宿主进程只调用一次；适配器的连接与发送状态由该宿主独占。 */
  createAdapter(context: ConnectorAdapterContext): ConnectorAdapter;
}

/** 插件 `activate` 所需的最小注册面。 */
export interface ConnectorProviderRegistry {
  addConnectorProvider(provider: ConnectorProvider): void;
}

/** 在执行插件代码的边界核对运行时形状，避免一份坏贡献拖垮整个连接器目录。 */
export function assertConnectorProvider(value: unknown): asserts value is ConnectorProvider {
  const provider = value as Partial<ConnectorProvider> | null;
  if (
    provider === null ||
    typeof provider !== 'object' ||
    !/^\d+\.\d+\.\d+$/.test(provider.version ?? '') ||
    typeof provider.createAdapter !== 'function' ||
    !validDefinition(provider.definition)
  ) {
    throw new Error('连接器插件贡献的提供方定义不完整。');
  }
}

function validDefinition(value: unknown): value is ConnectorDefinition {
  const definition = value as Partial<ConnectorDefinition> | null;
  const capabilities = definition?.capabilities;
  return (
    definition !== null &&
    typeof definition === 'object' &&
    /^[a-z0-9][a-z0-9._-]{0,63}$/.test(definition.id ?? '') &&
    validText(definition.name, 100) &&
    validText(definition.description, 500) &&
    ['qr', 'credentials'].includes(definition.auth ?? '') &&
    validIcon(definition.icon) &&
    validSetup(definition.setup) &&
    typeof capabilities?.receiveTasks === 'boolean' &&
    typeof capabilities.reply === 'boolean' &&
    ['supported', 'conditional', 'unsupported'].includes(capabilities.sendProactive ?? '') &&
    typeof capabilities.groups === 'boolean' &&
    validMediaCapabilities(capabilities.media)
  );
}

function validMediaCapabilities(value: unknown): boolean {
  if (value === undefined) {
    return true;
  }
  const media = value as { inbound?: unknown; outbound?: unknown };
  const kinds = ['image', 'audio', 'video', 'file'];
  return [media.inbound, media.outbound].every(
    (side) =>
      Array.isArray(side) &&
      side.length <= kinds.length &&
      new Set(side).size === side.length &&
      side.every((kind) => kinds.includes(String(kind))),
  );
}

function validSetup(value: unknown): boolean {
  if (value === undefined) {
    return true;
  }
  const setup = value as ConnectorDefinition['setup'];
  if (
    setup === undefined ||
    !validText(setup.title, 100) ||
    !validText(setup.instructions, 1_000) ||
    !Array.isArray(setup.credentialFields) ||
    setup.credentialFields.length > 20 ||
    !['authenticated-account', 'allowlist'].includes(setup.senderMode) ||
    (setup.verificationCodeLabel !== undefined && !validText(setup.verificationCodeLabel, 100))
  ) {
    return false;
  }
  const keys = new Set<string>();
  for (const field of setup.credentialFields) {
    if (!validCredentialField(field) || keys.has(field.key)) {
      return false;
    }
    keys.add(field.key);
  }
  return true;
}

function validCredentialField(
  value: unknown,
): value is NonNullable<ConnectorDefinition['setup']>['credentialFields'][number] {
  const field = value as Record<string, unknown> | null;
  return (
    field !== null &&
    typeof field === 'object' &&
    /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(String(field.key ?? '')) &&
    validText(field.label, 100) &&
    typeof field.secret === 'boolean' &&
    typeof field.required === 'boolean' &&
    (field.help === undefined || validText(field.help, 300))
  );
}

function validText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= limit;
}

function validIcon(value: unknown): boolean {
  return (
    value === undefined ||
    (typeof value === 'string' &&
      value.length <= 350_000 &&
      /^data:image\/(?:png|webp|svg\+xml);base64,[a-zA-Z0-9+/]+={0,2}$/.test(value))
  );
}

/** 把提供方具体化为适配器，并核对插件声明与实际运行身份没有漂移。 */
export function createProviderAdapter(
  provider: ConnectorProvider,
  context: ConnectorAdapterContext,
): ConnectorAdapter {
  assertConnectorProvider(provider);
  const adapter = provider.createAdapter(context);
  if (adapter.definition.id !== provider.definition.id) {
    throw new Error(
      `连接器提供方 ${provider.definition.id} 创建了标识为 ${adapter.definition.id} 的适配器。`,
    );
  }
  return adapter;
}
