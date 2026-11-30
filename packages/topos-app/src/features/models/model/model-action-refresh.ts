/** 这些操作不改变共享模型目录，响应由所属设置页处理，不刷新整份工作区状态。 */
const SETTINGS_ACTIONS = new Set([
  'model.provider.list',
  'model.provider.progress',
  'model.provider.pull',
  'model.provider.stop',
  'model.presentation.get',
  'model.presentation.update',
  'model.group.list',
  'model.group.upsert',
  'model.group.remove',
  'model.group.preview',
  'model.group.history',
  'model.sources',
  'model.managed.status',
  'model.auxiliary.list',
  'auxiliary.route.get',
  'auxiliary.route.set',
  'model.exchange.preview',
  'model.exchange.cancel',
  'model.exchange.export',
  'model.local-import.scan',
  'model.removal.preview',
]);
export function keepsModelCatalog(method: string): boolean {
  return SETTINGS_ACTIONS.has(method);
}
