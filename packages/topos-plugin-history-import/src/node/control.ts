import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { HISTORY_SOURCES } from './adapters.js';
import { HistoryImporter } from './importer.js';
export const HISTORY_METHODS = [
  'history.sources',
  'history.scan',
  'history.preview',
  'history.commit',
  'history.status',
  'history.cancel',
] as const;
const owners = new WeakMap<object, Map<string, HistoryImporter>>();
function importerOf(context: PluginControlContext) {
  if (!context.runtime || !context.userId) {
    throw new Error('未提供当前用户的导入作用域。');
  }
  let users = owners.get(context.runtime);
  if (!users) {
    users = new Map();
    owners.set(context.runtime, users);
  }
  let importer = users.get(context.userId);
  if (!importer) {
    importer = new HistoryImporter();
    users.set(context.userId, importer);
  }
  return importer;
}
function text(params: Record<string, unknown>, key: string) {
  const value = params[key];
  if (typeof value !== 'string' || !value || value.length > 4096) {
    throw new Error('导入参数无效。');
  }
  return value;
}
export const historyControl = controlContribution(
  HISTORY_METHODS,
  async (context, method, params) => {
    const importer = importerOf(context);
    context.signal?.throwIfAborted();
    if (method === 'history.sources') {
      return HISTORY_SOURCES;
    }
    if (method === 'history.scan') {
      return importer.scan(text(params, 'sourceId'), text(params, 'directory'), context.signal);
    }
    if (method === 'history.preview') {
      return importer.preview(text(params, 'candidateId'), context.signal);
    }
    if (method === 'history.commit') {
      return importer.commit(text(params, 'previewId'), text(params, 'requestId'), context.signal);
    }
    if (method === 'history.cancel') {
      return importer.cancel();
    }
    return { publisher: 'unavailable', reason: 'task-seed-port-unavailable' };
  },
);
