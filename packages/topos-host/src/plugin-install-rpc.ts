import { PLUGIN_CONNECTION_RPC_METHODS } from '@topos/plugin-contract';
import {
  cancelPluginConnection,
  pluginConnectionStatus,
  connectPlugin,
  disconnectPlugin,
} from './plugin-connection-rpc.js';
import path from 'node:path';
import { createPluginInstallationService, PluginInstallationError } from '@topos/plugin-runtime';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { requiredString } from './json-rpc.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { pluginDetailsOf } from './plugin-detail-rpc.js';
import {
  mutatePluginDrafts,
  previewPluginSource,
  readPluginDrafts,
  type PluginDraftDocument,
} from './plugin-management-drafts.js';

const services = new WeakMap<ToposHost, ReturnType<typeof createPluginInstallationService>>();

export function pluginInstallationServiceOf(
  host: ToposHost,
): ReturnType<typeof createPluginInstallationService> {
  let service = services.get(host);
  if (service === undefined) {
    service = createPluginInstallationService({
      root: path.join(host.process.home, 'plugins'),
      docs: host.process.docs,
      reserved: () =>
        pluginCatalogOf(host)
          .filter((entry) => entry.source === 'bundled')
          .map((entry) => entry.manifest),
    });
    services.set(host, service);
  }
  return service;
}

type Handler = (host: ToposHost, params: Record<string, unknown>, signal?: AbortSignal) => unknown;
const handlers: Record<string, Handler> = {
  [PLUGIN_CONNECTION_RPC_METHODS.cancel]: (host, params) => {
    cancelPluginConnection(host, requiredString(params, 'pluginId'), params.attemptId);
    return { cancelled: true };
  },
  [PLUGIN_CONNECTION_RPC_METHODS.status]: (host, params) =>
    pluginConnectionStatus(host, requiredString(params, 'pluginId')),
  [PLUGIN_CONNECTION_RPC_METHODS.connect]: (host, params) =>
    connectPlugin(host, requiredString(params, 'pluginId'), params.fields),
  [PLUGIN_CONNECTION_RPC_METHODS.disconnect]: (host, params) =>
    disconnectPlugin(host, requiredString(params, 'pluginId')),

  'plugin.restore.inspect': (host, params) =>
    pluginInstallationServiceOf(host).inspectRestore(
      host.userId,
      requiredString(params, 'operationId'),
    ),
  'plugin.upgrade.inspect': (host, params, signal) =>
    pluginInstallationServiceOf(host).inspect(
      host.userId,
      requiredString(params, 'source'),
      signal,
      'upgrade',
    ),
  'plugin.uninstall.inspect': (host, params) =>
    pluginInstallationServiceOf(host).inspectRemoval(
      host.userId,
      requiredString(params, 'pluginId'),
    ),
  'plugin.details': (host, params) => pluginDetailsOf(host, requiredString(params, 'pluginId')),
  'plugin.installations.list': (host) => pluginInstallationServiceOf(host).list(host.userId),
  'plugin.install.inspect': (host, params, signal) =>
    pluginInstallationServiceOf(host).inspect(
      host.userId,
      requiredString(params, 'source'),
      signal,
    ),
  'plugin.install.confirm': (host, params) =>
    pluginInstallationServiceOf(host).confirm(host.userId, {
      candidateId: requiredString(params, 'candidateId'),
      confirmationToken: requiredString(params, 'confirmationToken'),
      generation: generationOf(params),
    }),
  'plugin.install.status': async (host, params) => {
    const id = requiredString(params, 'operationId');
    const row = (await pluginInstallationServiceOf(host).list(host.userId)).find(
      (entry) => entry.operationId === id,
    );
    if (row === undefined) {
      throw new HostError('PLUGIN_INSTALL_NOT_FOUND', '未找到该安装记录，请重新读取插件列表。');
    }
    return row;
  },
  'plugin.install.cancel': (host, params) =>
    pluginInstallationServiceOf(host).cancel(host.userId, requiredString(params, 'operationId')),
  'plugin.sources.preview': (_host, params) =>
    previewPluginSource(requiredString(params, 'locator')),
  'plugin.sources.list': (host) => readPluginDrafts(host.process.docs, host.userId, 'sources'),
  'plugin.sources.save': (host, params) =>
    mutatePluginDrafts(host.process.docs, host.userId, 'sources', params),
  'plugin.sources.remove': (host, params) =>
    mutatePluginDrafts(host.process.docs, host.userId, 'sources', params, true),
  'plugin.publish-drafts.list': (host) => listPublishDrafts(host),
  'plugin.publish-drafts.save': async (host, params) => {
    const candidateId = params.candidateId;
    const inspection =
      candidateId === undefined
        ? undefined
        : {
            candidateId: requiredString(params, 'candidateId'),
            ...(await pluginInstallationServiceOf(host).inspectionForDraft(
              host.userId,
              requiredString(params, 'candidateId'),
            )),
          };
    return mutatePluginDrafts(
      host.process.docs,
      host.userId,
      'publish-drafts',
      params,
      false,
      inspection,
    );
  },
  'plugin.publish-drafts.remove': (host, params) =>
    mutatePluginDrafts(host.process.docs, host.userId, 'publish-drafts', params, true),
};

function generationOf(params: Record<string, unknown>): number {
  if (typeof params.generation !== 'number' || !Number.isSafeInteger(params.generation)) {
    throw new HostError('INVALID_PARAMS', '安装确认已失效，请重新检查插件目录。');
  }
  return params.generation;
}

async function listPublishDrafts(host: ToposHost): Promise<PluginDraftDocument> {
  const doc = await readPluginDrafts(host.process.docs, host.userId, 'publish-drafts');
  const items = await Promise.all(
    doc.items.map(async (draft) => {
      if (!('inspection' in draft) || draft.inspection === undefined) {
        return draft;
      }
      try {
        const current = await pluginInstallationServiceOf(host).inspectionForDraft(
          host.userId,
          draft.inspection.candidateId,
        );
        if (current.digest === draft.inspection.digest) {
          return draft;
        }
      } catch {
        // 保存的是历史检查事实；候选缺席或变化时，当前验证状态回到未检查。
      }
      return { ...draft, validation: 'not-checked' as const };
    }),
  );
  return { ...doc, items };
}

export const pluginManagementMethods: Readonly<Record<string, Handler>> = Object.fromEntries(
  Object.entries(handlers).map(([method, handler]) => [
    method,
    async (host: ToposHost, params: Record<string, unknown>, signal?: AbortSignal) => {
      try {
        return await handler(host, params, signal);
      } catch (error) {
        if (error instanceof HostError) {
          throw error;
        }
        if (signal?.aborted === true) {
          throw new HostError('PLUGIN_INSTALL_CANCELLED', '插件检查已取消，可重新选择插件目录。');
        }
        const code =
          error instanceof PluginInstallationError ? error.code : 'PLUGIN_MANAGEMENT_FAILED';
        throw new HostError(code, '插件管理操作未完成，请检查本地插件目录和安装记录后重试。');
      }
    },
  ]),
);
