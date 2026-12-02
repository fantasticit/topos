import type { ToposHost } from './host.js';
import { readModelDoc } from './model-doc.js';
import { requiredString, optionalString } from './json-rpc.js';
import { previewModelGroup, recentModelGroupSelections } from './model-groups.js';
import {
  readModelSettings,
  removeModelGroup,
  saveModelGroup,
  updateModelPresentation,
} from './model-settings.js';
import { listModelSources, MANAGED_SOURCE_STATUS } from './model-sources.js';
import { ModelExchange, exportModelConfig, modelConfigLink } from './model-exchange.js';
import { modelError } from './model-management-values.js';
import { scanLocalModelSources } from './local-model-import.js';
import { loadLocalModelSources } from './local-model-import-sources.js';
import { listAuxiliaryModels, setAuxiliaryModel } from './model-auxiliary.js';
import { previewModelRemoval, confirmModelRemoval } from './model-removal.js';

export const MODEL_MANAGEMENT_METHODS = [
  'model.presentation.get',
  'model.presentation.update',
  'model.group.list',
  'model.group.upsert',
  'model.group.remove',
  'model.group.preview',
  'model.group.history',
  'model.sources',
  'model.managed.status',
  'model.exchange.preview',
  'model.exchange.confirm',
  'model.exchange.cancel',
  'model.exchange.export',
  'model.local-import.scan',
  'model.auxiliary.list',
  'model.auxiliary.set',
  'model.removal.preview',
  'model.removal.confirm',
] as const;

const exchanges = new WeakMap<ToposHost, ModelExchange>();

export function modelExchangeFor(host: ToposHost): ModelExchange {
  let exchange = exchanges.get(host);
  if (exchange === undefined) {
    exchange = new ModelExchange(
      host.process.docs,
      host.userId,
      Date.now,
      () => !host.process.disposed,
    );
    exchanges.set(host, exchange);
  }
  return exchange;
}

export async function handleModelManagement(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const docs = host.process.docs;
  if (method === 'model.group.history') {
    return recentModelGroupSelections(
      docs,
      host.userId,
      optionalString(params, 'workspaceId'),
      optionalString(params, 'sessionId'),
    );
  }
  if (method === 'model.removal.preview') {
    return previewModelRemoval(host, params);
  }
  if (method === 'model.removal.confirm') {
    return confirmModelRemoval(host, params);
  }
  if (method === 'model.auxiliary.list') {
    return listAuxiliaryModels(host);
  }
  if (method === 'model.auxiliary.set') {
    return setAuxiliaryModel(host, params);
  }
  if (method === 'model.local-import.scan') {
    return scanLocalModelSources(
      { home: host.process.homedir, env: host.env },
      modelExchangeFor(host),
      await loadLocalModelSources(),
    );
  }
  if (method === 'model.presentation.get' || method === 'model.group.list') {
    return readModelSettings(docs, host.userId);
  }
  if (method === 'model.presentation.update') {
    return updateModelPresentation(docs, host.userId, params);
  }
  if (method === 'model.group.upsert') {
    return saveModelGroup(docs, host.userId, params.expectedRevision, params.group);
  }
  if (method === 'model.group.remove') {
    return removeModelGroup(
      docs,
      host.userId,
      params.expectedRevision,
      requiredString(params, 'groupId'),
    );
  }
  if (method === 'model.group.preview') {
    return previewModelGroup(
      docs,
      host.userId,
      requiredString(params, 'groupId'),
      await readModelDoc(docs),
    );
  }
  if (method === 'model.sources') {
    return {
      sources: listModelSources(
        await readModelDoc(docs),
        (await readModelSettings(docs, host.userId)).sourceOrder,
      ),
    };
  }
  if (method === 'model.managed.status') {
    return MANAGED_SOURCE_STATUS;
  }
  return exchangeFrom(host, method, params);
}

async function exchangeFrom(host: ToposHost, method: string, params: Record<string, unknown>) {
  const exchange = modelExchangeFor(host);
  if (method === 'model.exchange.preview') {
    if (params.kind !== 'file' && params.kind !== 'link') {
      return modelError('INVALID_PARAMS', '导入类型无效，请选择文件或配置链接。');
    }
    return exchange.preview(requiredString(params, 'content'), params.kind);
  }
  if (method === 'model.exchange.confirm') {
    return exchange.confirm(requiredString(params, 'draftId'), params);
  }
  if (method === 'model.exchange.cancel') {
    return { cancelled: exchange.cancel(requiredString(params, 'draftId')) };
  }
  if (method === 'model.exchange.export') {
    const doc = await readModelDoc(host.process.docs);
    return params.kind === 'link'
      ? { link: modelConfigLink(doc, params) }
      : { content: JSON.stringify(exportModelConfig(doc, params), null, 2) };
  }
  return modelError('UNKNOWN_METHOD', '模型管理操作不存在，请刷新应用后重试。');
}
