import type { ToposHost } from './host.js';
import { readModelDoc } from './model-doc.js';
import { requiredString } from './json-rpc.js';
import {
  objectOf,
  onlyKeys,
  readLocalDocument,
  updateLocalDocument,
  requireRevision,
  revisionOf,
} from './local-document.js';
import { HostError } from './errors.js';
interface Favorite {
  profileId: string;
  sourceKey: string;
  modelId: string;
  parameters: Record<string, number>;
}
interface Favorites {
  schemaVersion: 1;
  revision: number;
  items: Favorite[];
}
const FILE = 'model-favorites.json';
const initial = (): Favorites => ({ schemaVersion: 1, revision: 0, items: [] });
function parametersOf(raw: unknown): Record<string, number> {
  const params = objectOf(raw);
  onlyKeys(params, ['temperature', 'topP', 'maxOutputTokens']);
  for (const [key, value] of Object.entries(params)) {
    const limits: Record<string, number> = { temperature: 2, topP: 1, maxOutputTokens: 1_000_000 };
    const max = limits[key]!;
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > max ||
      (key === 'maxOutputTokens' && (!Number.isInteger(value) || value === 0))
    ) {
      throw new HostError('INVALID_PARAMS', '模型参数无效，请检查支持范围后重试。');
    }
  }
  return params as Record<string, number>;
}
function decode(raw: unknown): Favorites {
  const doc = objectOf(raw);
  if (doc.schemaVersion !== 1 || !Array.isArray(doc.items) || doc.items.length > 200) {
    throw new Error('收藏文档无效');
  }
  return {
    schemaVersion: 1,
    revision: revisionOf(doc.revision),
    items: doc.items.map((raw: unknown) => {
      const item = objectOf(raw);
      return {
        profileId: requiredString(item, 'profileId'),
        sourceKey: requiredString(item, 'sourceKey'),
        modelId: requiredString(item, 'modelId'),
        parameters: parametersOf(item.parameters),
      };
    }),
  };
}
export async function readModelFavorites(host: ToposHost) {
  const favorites = await readLocalDocument(host, FILE, decode, initial);
  const models = await readModelDoc(host.process.docs);
  return {
    ...favorites,
    items: favorites.items.map((item) => ({
      ...item,
      availability: models.profiles.some(
        (profile) =>
          profile.id === item.profileId &&
          profile.channelId === item.sourceKey &&
          profile.remoteModelId === item.modelId,
      )
        ? 'configured'
        : 'missing',
    })),
  };
}
export async function saveModelFavorite(host: ToposHost, params: Record<string, unknown>) {
  onlyKeys(params, ['revision', 'profileId', 'parameters', 'remove']);
  const revision = revisionOf(params.revision);
  const profileId = requiredString(params, 'profileId');
  if (params.remove !== undefined && typeof params.remove !== 'boolean') {
    throw new HostError('INVALID_PARAMS', '收藏操作无效，请重新选择模型。');
  }
  const parameters = parametersOf(params.parameters ?? {});
  const model = (await readModelDoc(host.process.docs)).profiles.find(
    (one) => one.id === profileId,
  );
  if (params.remove !== true && model === undefined) {
    throw new HostError('MODEL_NOT_FOUND', '模型已不存在，请重新读取模型列表。');
  }
  await updateLocalDocument(host, FILE, decode, initial, (current) => {
    requireRevision(current.revision, revision);
    const items = current.items.filter((one) => one.profileId !== profileId);
    if (params.remove !== true && model !== undefined) {
      items.push({
        profileId,
        sourceKey: model.channelId,
        modelId: model.remoteModelId,
        parameters,
      });
    }
    if (items.length > 200) {
      throw new HostError('FAVORITES_LIMIT', '收藏数量已达上限，请移除不再使用的模型。');
    }
    return { schemaVersion: 1 as const, revision: revision + 1, items };
  });
  return readModelFavorites(host);
}
export const modelFavoriteMethods = {
  'model.favorites.list': (host: ToposHost) => readModelFavorites(host),
  'model.favorites.save': saveModelFavorite,
};
