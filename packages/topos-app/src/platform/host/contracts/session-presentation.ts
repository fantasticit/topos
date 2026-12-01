import {
  sessionEngineBindingOf,
  sessionExecutorOf,
  sessionIdentityOf,
  type PluginSessionPresentation,
} from '@topos/plugin-contract';

/** 控制面只接受闭合的通用会话展示字段；未知或错型字段不进入界面状态。 */
export function sessionPresentationOf(value: unknown): PluginSessionPresentation | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const source = value as Readonly<Record<string, unknown>>;
  const identity = sessionIdentityOf(source.identity);
  const executor = sessionExecutorOf(source.executor);
  const engineBinding = sessionEngineBindingOf(source.engineBinding);
  const presentation: PluginSessionPresentation = {
    ...(identity ? { identity } : {}),
    ...(executor ? { executor } : {}),
    ...(engineBinding ? { engineBinding } : {}),
    ...(typeof source.title === 'string' && source.title.trim() !== ''
      ? { title: source.title }
      : {}),
    ...(typeof source.icon === 'string' ? { icon: source.icon } : {}),
    ...(typeof source.executorIcon === 'string' ? { executorIcon: source.executorIcon } : {}),
    ...(typeof source.pinned === 'boolean' ? { pinned: source.pinned } : {}),
    ...(typeof source.notifyNeedsInput === 'boolean'
      ? { notifyNeedsInput: source.notifyNeedsInput }
      : {}),
    // 这两格只认一个字面量（U20）：缺省即「进列表」「可复用」。
    ...(source.hidden === true ? { hidden: true } : {}),
    ...(source.reusable === false ? { reusable: false } : {}),
  };
  return Object.keys(presentation).length === 0 ? undefined : presentation;
}
