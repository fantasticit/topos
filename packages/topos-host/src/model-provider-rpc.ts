import type { ModelProviderDeclaration } from '@topos/plugin-contract';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { enabledPluginIdsOf } from './enabled-plugin-set.js';
import { callPluginControl } from './plugin-call-rpc.js';
import { mutateModelDoc, readModelDoc } from './model-doc.js';
import {
  mergeProviderModels,
  normalizedProviderUrl,
  providerIdentity,
  type ProviderModel,
} from './model-provider-registration.js';
import { asRecord, requiredString } from './json-rpc.js';

export const MODEL_PROVIDER_METHODS = [
  'model.provider.list',
  'model.provider.probe',
  'model.provider.add',
  'model.provider.refresh',
  'model.provider.update',
  'model.provider.pull',
  'model.provider.progress',
  'model.provider.stop',
] as const;
interface OwnedProvider extends ModelProviderDeclaration {
  readonly ownerId: string;
  readonly available: boolean;
}
async function providersOf(host: ToposHost): Promise<readonly OwnedProvider[]> {
  const enabled = await enabledPluginIdsOf(host);
  return pluginCatalogOf(host).flatMap((entry) =>
    (entry.manifest.declares.modelProviders ?? []).map((provider) => ({
      ...provider,
      ownerId: entry.manifest.id,
      available: enabled.has(entry.manifest.id),
    })),
  );
}
function unavailable(): never {
  throw new HostError(
    'MODEL_PROVIDER_UNAVAILABLE',
    '来源插件已停用或不可用，请在插件设置中启用后重试。',
  );
}
async function providerOf(host: ToposHost, kind: string, ownerId?: string) {
  const matches = (await providersOf(host)).filter(
    (one) => one.kind === kind && (ownerId === undefined || one.ownerId === ownerId),
  );
  if (matches.length !== 1 || !matches[0]!.available) {
    return unavailable();
  }
  return matches[0]!;
}
async function invoke(
  host: ToposHost,
  provider: OwnedProvider,
  operation: keyof ModelProviderDeclaration['controls'],
  input: Record<string, unknown>,
) {
  const method = provider.controls[operation];
  if (method === undefined) {
    throw new HostError('MODEL_PROVIDER_OPERATION_UNAVAILABLE', '此供应商不支持该操作。');
  }
  return callPluginControl(host, { pluginId: provider.ownerId, method, params: input });
}
function modelsOf(value: unknown): readonly ProviderModel[] {
  if (!Array.isArray(value) || value.length > 10000) {
    throw new Error('模型目录无法读取，请重新检测供应商。');
  }
  const models = value.map((raw) => {
    const one = asRecord(raw, 'model');
    return {
      id: requiredString(one, 'id'),
      ...(['chat', 'embedding', 'unclassified'].includes(String(one.purpose))
        ? { purpose: one.purpose as NonNullable<ProviderModel['purpose']> }
        : {}),
      ...(typeof one.displayName === 'string' ? { displayName: one.displayName } : {}),
      ...(typeof one.size === 'number' ? { size: one.size } : {}),
    };
  });
  if (new Set(models.map((one) => one.id)).size !== models.length) {
    throw new Error('模型目录存在重复条目，请检查服务后重试。');
  }
  return models;
}
async function detect(
  host: ToposHost,
  provider: OwnedProvider,
  baseUrl: string,
): Promise<Record<string, unknown> & { baseUrl: string; transportBaseUrl: string }> {
  const result = asRecord(await invoke(host, provider, 'detect', { baseUrl }), 'detect');
  return {
    ...result,
    baseUrl: normalizedProviderUrl(typeof result.baseUrl === 'string' ? result.baseUrl : baseUrl),
    transportBaseUrl: normalizedProviderUrl(requiredString(result, 'transportBaseUrl')),
  };
}
async function register(
  host: ToposHost,
  provider: OwnedProvider,
  baseUrl: string,
  displayName?: string,
  channelId?: string,
  credentials?: Record<string, unknown>,
) {
  const found = await detect(host, provider, baseUrl);
  if (found.connected !== true) {
    throw new HostError(
      'MODEL_PROVIDER_DETECT_FAILED',
      '无法连接供应商。请确认服务已启动、地址正确后重新检测。',
    );
  }
  const models = modelsOf(
    await invoke(host, provider, 'listModels', {
      baseUrl: found.baseUrl,
      ...(credentials === undefined ? {} : { credentials }),
    }),
  );
  // 网络结果回到临界区前重新验证贡献者，停用期间不登记成功结果。
  await providerOf(host, provider.kind, provider.ownerId);
  return mutateModelDoc(host.process.docs, (doc) => {
    const previous =
      channelId === undefined ? undefined : doc.channels.find((one) => one.id === channelId);
    if (channelId !== undefined && previous === undefined) {
      throw new Error('供应商已移除，请刷新列表。');
    }
    const source = {
      kind: provider.kind,
      ownerId: provider.ownerId,
      baseUrl: found.baseUrl,
      transportBaseUrl: found.transportBaseUrl,
      displayName: displayName ?? provider.displayName,
      ...(typeof credentials?.apiKey === 'string' ? { apiKey: credentials.apiKey } : {}),
    };
    const base =
      previous === undefined
        ? doc
        : {
            ...doc,
            channels: doc.channels.map((one) =>
              one.id === channelId
                ? {
                    ...one,
                    baseUrl: found.transportBaseUrl,
                    provider: {
                      kind: provider.kind,
                      ownerId: provider.ownerId,
                      baseUrl: found.baseUrl,
                    },
                  }
                : one,
            ),
          };
    const merged = mergeProviderModels(base, source, models, true);
    return { doc: merged.doc, result: { id: merged.id, models } };
  });
}

/** 私有旧配置的地址由其所有者返回；迁移记录与渠道在同一原子写中提交。 */
async function migrateDetected(
  host: ToposHost,
  provider: OwnedProvider,
  result: Record<string, unknown>,
) {
  const doc = await readModelDoc(host.process.docs);
  const candidates = [
    ...(Array.isArray(result.legacyBaseUrls) ? result.legacyBaseUrls : []),
    ...doc.channels
      .filter(
        (one) =>
          one.provider === undefined &&
          (one.providerId === provider.kind ||
            [result.baseUrl, result.transportBaseUrl].includes(normalizedProviderUrl(one.baseUrl))),
      )
      .map((one) => one.baseUrl),
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string') {
      continue;
    }
    const found = await detect(host, provider, raw);
    const baseUrl = found.baseUrl;
    const identity = providerIdentity(provider.kind, baseUrl);
    if ((await readModelDoc(host.process.docs)).providerMigrations?.includes(identity)) {
      continue;
    }
    await mutateModelDoc(host.process.docs, (doc) => {
      if (doc.providerMigrations?.includes(identity)) {
        return { doc, result: undefined };
      }
      const merged = mergeProviderModels(
        doc,
        {
          kind: provider.kind,
          ownerId: provider.ownerId,
          baseUrl,
          transportBaseUrl: found.transportBaseUrl,
          displayName: provider.displayName,
        },
        [],
        true,
        false,
      );
      return { doc: merged.doc, result: undefined };
    });
  }
}
export async function providerAvailability(host: ToposHost) {
  return new Set(
    (await providersOf(host))
      .filter((one) => one.available)
      .map((one) => `${one.ownerId}:${one.kind}`),
  );
}
export async function handleModelProvider(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === 'model.provider.list') {
    return providersOf(host);
  }
  if (method === 'model.provider.probe') {
    const provider = await providerOf(host, requiredString(params, 'kind'));
    const result = await detect(host, provider, requiredString(params, 'baseUrl'));
    await migrateDetected(host, provider, result);
    return result;
  }
  if (method === 'model.provider.add') {
    const provider = await providerOf(host, requiredString(params, 'kind'));
    return register(
      host,
      provider,
      requiredString(params, 'baseUrl'),
      undefined,
      undefined,
      params.credentials === undefined ? undefined : asRecord(params.credentials, 'credentials'),
    );
  }
  const doc = await readModelDoc(host.process.docs);
  const channel = doc.channels.find((one) => one.id === params.channelId);
  if (channel?.provider === undefined) {
    return unavailable();
  }
  const provider = await providerOf(host, channel.provider.kind, channel.provider.ownerId);
  if (method === 'model.provider.refresh' || method === 'model.provider.update') {
    return register(
      host,
      provider,
      typeof params.baseUrl === 'string' ? params.baseUrl : channel.provider.baseUrl,
      channel.displayName,
      channel.id,
      doc.channelSecrets[channel.id] === undefined
        ? undefined
        : { apiKey: doc.channelSecrets[channel.id] },
    );
  }
  const operations = {
    'model.provider.pull': 'pullModel',
    'model.provider.progress': 'status',
    'model.provider.stop': 'cancel',
  } as const;
  const operation = operations[method as keyof typeof operations];
  if (operation === undefined) {
    throw new Error('供应商操作无效。');
  }
  return invoke(host, provider, operation, {
    baseUrl: channel.provider.baseUrl,
    ...(params.model === undefined ? {} : { model: params.model }),
    ...(params.operationId === undefined ? {} : { operationId: params.operationId }),
  });
}
