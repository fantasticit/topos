import { ControlError } from '@topos/core/plugin-control';
import {
  assertLive,
  exclusive,
  libraryKey,
  readRecord,
  type LibraryAccess,
} from './library-storage.js';
import { record, text } from './hub-http.js';
import type { HubSource } from './hub-types.js';

const PRESETS: readonly HubSource[] = [
  {
    id: 'tencent',
    name: '腾讯 SkillHub',
    kind: 'tencent-skillhub',
    baseUrl: 'https://api.skillhub.cn',
    enabled: true,
  },
  {
    id: 'clawhub',
    name: 'ClawHub',
    kind: 'clawhub-compatible',
    baseUrl: 'https://clawhub.ai',
    enabled: true,
  },
];
function parseSource(value: unknown): HubSource {
  const raw = record(value);
  if (
    typeof raw.id !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,64}$/u.test(raw.id) ||
    !text(raw.name) ||
    String(raw.name).length > 80 ||
    !['tencent-skillhub', 'clawhub-compatible'].includes(String(raw.kind)) ||
    typeof raw.enabled !== 'boolean'
  ) {
    throw new ControlError('INVALID_PARAMS', '技能源名称或类型无效。请检查后重新保存。');
  }
  const url = new URL(String(raw.baseUrl));
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new ControlError(
      'INVALID_PARAMS',
      '来源地址必须使用 HTTPS，本机地址可使用 HTTP，且不能包含凭证、查询或片段。请修正后保存。',
    );
  }
  return {
    id: raw.id,
    name: String(raw.name).trim(),
    kind: raw.kind as HubSource['kind'],
    enabled: raw.enabled,
    baseUrl: url.href.replace(/\/+$/u, ''),
    ...(raw.hasToken === true ? { hasToken: true } : {}),
  };
}
export async function readHubSources(access: LibraryAccess) {
  const stored = await readRecord(access, libraryKey(access, 'hubs.json'));
  if (stored === null) {
    return { revision: 0, sources: PRESETS };
  }
  if (!Number.isSafeInteger(stored.revision) || !Array.isArray(stored.sources)) {
    throw new ControlError('HUB_SOURCES_INVALID', '技能源配置无法读取。请恢复有效备份后重试。');
  }
  return { revision: stored.revision as number, sources: stored.sources.map(parseSource) };
}
export async function saveHubSources(access: LibraryAccess, params: Record<string, unknown>) {
  if (!Array.isArray(params.sources) || params.sources.length > 20) {
    throw new ControlError('INVALID_PARAMS', '最多可配置 20 个技能源。请减少来源后保存。');
  }
  let sources = params.sources.map(parseSource);
  if (new Set(sources.map((one) => one.id)).size !== sources.length) {
    throw new ControlError('INVALID_PARAMS', '技能源标识重复。请重新添加来源。');
  }
  return exclusive(access, libraryKey(access, 'hubs.json'), async () => {
    const previous = await readHubSources(access);
    if (previous.revision !== params.expectedRevision) {
      throw new ControlError('HUB_SOURCE_CONFLICT', '技能源已在其他窗口修改。请重新读取后保存。');
    }
    sources = sources.map((source) => ({
      ...source,
      hasToken: previous.sources.find((one) => one.id === source.id)?.hasToken === true,
    }));
    for (const source of sources) {
      const old = previous.sources.find((one) => one.id === source.id);
      if (source.hasToken && (old?.baseUrl !== source.baseUrl || old.kind !== source.kind)) {
        throw new ControlError(
          'HUB_TOKEN_SCOPE_CHANGED',
          '配置了凭证的来源不能直接更换地址或协议。请先清除凭证后重试。',
        );
      }
    }
    for (const old of previous.sources) {
      if (old.hasToken && !sources.some((one) => one.id === old.id)) {
        if (!access.context.secrets) {
          throw new ControlError(
            'SECRETS_UNAVAILABLE',
            '系统凭证存储不可用，无法清除来源凭证。请恢复钥匙串后重试。',
          );
        }
        await access.context.secrets.delete(`hub:${old.id}`);
      }
    }
    assertLive(access);
    const result = { revision: previous.revision + 1, sources };
    await access.runtime.docs.write(
      libraryKey(access, 'hubs.json'),
      JSON.stringify({ version: 1, ...result }),
    );
    return result;
  });
}
export async function hubSource(access: LibraryAccess, id: string): Promise<HubSource> {
  const source = (await readHubSources(access)).sources.find((one) => one.id === id);
  if (source === undefined) {
    throw new ControlError('HUB_SOURCE_MISSING', '所选技能源已删除。请重新选择来源。');
  }
  if (!source.enabled) {
    throw new ControlError('HUB_SOURCE_DISABLED', '所选技能源已停用。请在管理来源中启用后重试。');
  }
  return source;
}
export async function hubSecret(access: LibraryAccess, params: Record<string, unknown>) {
  const id = String(params.sourceId);
  const source = (await readHubSources(access)).sources.find((one) => one.id === id);
  if (source === undefined || source.kind !== 'clawhub-compatible') {
    throw new ControlError('INVALID_PARAMS', '请先保存 ClawHub 兼容来源，再配置凭证。');
  }
  const secrets = access.context.secrets;
  if (!secrets) {
    throw new ControlError('SECRETS_UNAVAILABLE', '系统凭证存储不可用。请使用匿名来源。');
  }
  return exclusive(access, libraryKey(access, 'hubs.json'), async () => {
    const current = await readHubSources(access);
    if (params.expectedRevision !== current.revision) {
      throw new ControlError('HUB_SOURCE_CONFLICT', '来源配置已变更。请刷新后重试。');
    }
    if (params.token === '') {
      await secrets.delete(`hub:${id}`);
    } else if (
      typeof params.token === 'string' &&
      params.token.length <= 4096 &&
      !/[\r\n]/u.test(params.token)
    ) {
      await secrets.set(`hub:${id}`, params.token);
    } else {
      throw new ControlError('INVALID_PARAMS', '凭证格式无效。请重新输入。');
    }
    assertLive(access);
    const sources = current.sources.map((one) =>
      one.id === id ? { ...one, hasToken: params.token !== '' } : one,
    );
    await access.runtime.docs.write(
      libraryKey(access, 'hubs.json'),
      JSON.stringify({ version: 1, revision: current.revision + 1, sources }),
    );
    return { revision: current.revision + 1, sources };
  });
}
