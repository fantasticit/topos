import { BRAND_NAME } from './brand.js';
import {
  isEndpointProtocol,
  validateModelChannel,
  validateModelProfile,
  type ModelChannel,
  type ModelProfile,
  type ModelModality,
} from '@topos/core';
import { validateThinking } from '@topos/core/thinking';
import {
  integer,
  modelError,
  record,
  safeEndpoint,
  strings,
  text,
} from './model-management-values.js';

export interface ExchangeChannel extends ModelChannel {
  readonly exportId: string;
}
export interface ExchangeProfile extends ModelProfile {
  readonly exportId: string;
  readonly channelRef: string;
}
export interface ModelConfigExchange {
  readonly format: 'topos-model-config';
  readonly version: { readonly major: 1; readonly minor: number };
  readonly channels: readonly ExchangeChannel[];
  readonly profiles: readonly ExchangeProfile[];
  readonly credentials: Readonly<Record<string, string>>;
}

function exact(value: Record<string, unknown>, fields: readonly string[]) {
  if (Object.keys(value).some((key) => !fields.includes(key))) {
    modelError('INVALID_PARAMS', '配置含不支持的字段，请使用当前版本导出的配置。');
  }
}

function channelOf(raw: unknown): ExchangeChannel {
  const value = record(raw);
  exact(value, [
    'exportId',
    'displayName',
    'protocol',
    'providerId',
    'baseUrl',
    'auth',
    'credentialHeader',
  ]);
  if (!isEndpointProtocol(value.protocol) || !['none', 'bearer'].includes(String(value.auth))) {
    return modelError(
      'MODEL_IMPORT_PROTOCOL',
      '该模型协议或认证方式暂不支持，请手动配置受支持的来源。',
    );
  }
  const exportId = text(value.exportId);
  const channel: ExchangeChannel = {
    id: exportId,
    exportId,
    displayName: text(value.displayName),
    protocol: value.protocol,
    auth: value.auth as ModelChannel['auth'],
    baseUrl: safeEndpoint(value.baseUrl),
    ...(value.providerId === undefined ? {} : { providerId: text(value.providerId) }),
    ...(value.credentialHeader === undefined
      ? {}
      : { credentialHeader: value.credentialHeader as ModelChannel['credentialHeader'] }),
  };
  validateModelChannel(channel);
  return channel;
}

function profileOf(raw: unknown): ExchangeProfile {
  const value = record(raw);
  exact(value, [
    'exportId',
    'channelRef',
    'displayName',
    'remoteModelId',
    'purpose',
    'inputModalities',
    'outputModalities',
    'defaults',
    'thinking',
    'contextWindow',
    'rpmLimit',
    'usageScope',
  ]);
  const exportId = text(value.exportId);
  const purpose = text(value.purpose);
  const defaults = record(value.defaults);
  exact(defaults, ['purpose', 'temperature', 'topP', 'maxOutputTokens', 'dimensions']);
  if (defaults.purpose !== undefined && defaults.purpose !== purpose) {
    return modelError('INVALID_PARAMS', '模型用途与参数类型不一致，请修正配置后重试。');
  }
  const profile = {
    id: exportId,
    exportId,
    channelRef: text(value.channelRef),
    channelId: text(value.channelRef),
    displayName: text(value.displayName),
    remoteModelId: text(value.remoteModelId),
    purpose,
    inputModalities: strings(value.inputModalities) as ModelModality[],
    outputModalities: strings(value.outputModalities) as ModelModality[],
    defaults: { ...defaults, purpose },
    fillUsage: [],
    ...(value.thinking === undefined ? {} : { thinking: validateThinking(value.thinking) }),
    ...(value.contextWindow === undefined
      ? {}
      : { contextWindow: integer(value.contextWindow, 1) }),
    ...(value.rpmLimit === undefined ? {} : { rpmLimit: integer(value.rpmLimit, 1) }),
    ...(value.usageScope === undefined
      ? {}
      : { usageScope: value.usageScope as ModelProfile['usageScope'] }),
  } as ExchangeProfile;
  if (
    value.usageScope !== undefined &&
    value.usageScope !== 'cache-included' &&
    value.usageScope !== 'cache-excluded'
  ) {
    return modelError('INVALID_PARAMS', '用量口径无效，请修正配置后重试。');
  }
  validateModelProfile(profile);
  return profile;
}

function parseLink(source: string): string {
  if (Buffer.byteLength(source) > 32768) {
    return modelError('INVALID_PARAMS', '模型配置链接过长，请改用文件导入。');
  }
  const url = new URL(source);
  const names = [...url.searchParams.keys()];
  const correct =
    url.protocol === 'topos:' &&
    url.hostname === 'provider' &&
    url.pathname === '/import' &&
    url.searchParams.get('v') === '1';
  if (
    !correct ||
    url.hash ||
    url.username ||
    url.password ||
    url.port ||
    names.length !== 2 ||
    !names.includes('data')
  ) {
    return modelError('INVALID_PARAMS', `模型配置链接格式不受支持，请使用${BRAND_NAME}配置链接。`);
  }
  const encoded = url.searchParams.get('data') ?? '';
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) {
    return modelError('INVALID_PARAMS', '模型配置链接内容无效，请重新复制完整链接。');
  }
  const bytes = Buffer.from(encoded, 'base64url');
  if (bytes.length > 24576 || bytes.toString('base64url') !== encoded) {
    return modelError('INVALID_PARAMS', '模型配置链接内容无效或过长，请改用文件导入。');
  }
  return bytes.toString('utf8');
}

export function decodeModelConfig(source: string, kind: 'file' | 'link'): ModelConfigExchange {
  try {
    const json = kind === 'link' ? parseLink(source) : source;
    if (Buffer.byteLength(json) > 4 * 1024 * 1024) {
      return modelError('INVALID_PARAMS', '模型配置文件超过 4 MiB，请减少条目后重试。');
    }
    const value = record(JSON.parse(json));
    exact(value, ['format', 'version', 'channels', 'profiles', 'credentials']);
    const version = record(value.version);
    if (value.format !== 'topos-model-config' || version.major !== 1) {
      return modelError('MODEL_IMPORT_VERSION', '模型配置版本不受支持，请使用当前版本导出的配置。');
    }
    if (
      !Array.isArray(value.channels) ||
      value.channels.length > 50 ||
      !Array.isArray(value.profiles) ||
      value.profiles.length > 10000
    ) {
      return modelError('INVALID_PARAMS', '模型配置条目超出允许范围，请减少条目。');
    }
    const channels = value.channels.map(channelOf);
    const profiles = value.profiles.map(profileOf);
    const channelIds = new Set(channels.map((one) => one.exportId));
    const profileIds = new Set(profiles.map((one) => one.exportId));
    if (
      channelIds.size !== channels.length ||
      profileIds.size !== profiles.length ||
      profiles.some((one) => !channelIds.has(one.channelRef))
    ) {
      return modelError('INVALID_PARAMS', '模型配置引用无效或重复，请修正后重试。');
    }
    const rawSecrets = value.credentials === undefined ? {} : record(value.credentials);
    const credentials: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const [id, secret] of Object.entries(rawSecrets)) {
      if (!channelIds.has(id) || kind === 'link') {
        return modelError('INVALID_PARAMS', '链接不允许携带认证凭据，请使用无密钥配置。');
      }
      credentials[id] = text(secret, 4096);
    }
    return {
      format: 'topos-model-config',
      version: { major: 1, minor: integer(version.minor) },
      channels,
      profiles,
      credentials,
    };
  } catch (error) {
    if (error instanceof Error && 'code' in error) {
      throw error;
    }
    return modelError('INVALID_PARAMS', '模型配置无法解析，请检查文件格式后重试。');
  }
}
