const TERMINAL = new Set(['done', 'completed', 'failed', 'cancelled', 'interrupted']);

/** 仅领域事实触发刷新；调用标识按运行隔离，兼容未携带名称的旧定稿。 */
export function createBoardEventListener(
  refresh: () => Promise<void>,
  report: (error: unknown) => void,
) {
  const tools = new Map<string, string>();
  return (event: Readonly<Record<string, unknown>>, runId = '') => {
    const key = `${runId}\u0000${String(event.callId)}`;
    if (event.type === 'tool.started' && typeof event.name === 'string') {
      tools.set(key, event.name);
      if (tools.size > 256) {
        tools.delete(tools.keys().next().value!);
      }
      return;
    }
    const name = event.name ?? tools.get(key);
    if (event.type === 'tool.finished') {
      tools.delete(key);
    }
    const changed =
      event.type === 'member.report' ||
      (event.type === 'member.status' &&
        typeof event.status === 'string' &&
        TERMINAL.has(event.status)) ||
      (event.type === 'tool.finished' && name === 'blackboard_write');
    if (changed) {
      void refresh().catch(report);
    }
  };
}
