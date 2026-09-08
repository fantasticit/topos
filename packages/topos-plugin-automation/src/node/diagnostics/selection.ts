import { ControlError as HostError } from '@topos/core/plugin-control';
import type { DiagnosticsSelection } from './bundle.js';
function idsOf(
  params: Record<string, unknown>,
  field: string,
  what: string,
): readonly string[] | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.some((one) => typeof one !== 'string' || one === '')) {
    throw new HostError(
      'DIAGNOSTICS_INVALID_SELECTION',
      `导出诊断信息时收到的${what}无效，本次导出没有执行。` +
        '这通常说明应用界面与后台服务的版本不一致。' +
        '请退出并重新打开应用；若仍然如此，请更新到同一版本后重试。',
      { rpcCode: -32602 },
    );
  }
  return value as readonly string[];
}

export function selectionOf(params: Record<string, unknown>): DiagnosticsSelection {
  const taskIds = idsOf(params, 'taskIds', '定时任务选择');
  const sessionIds = idsOf(params, 'sessionIds', '对话选择');
  return {
    ...(taskIds === undefined ? {} : { taskIds }),
    ...(sessionIds === undefined ? {} : { sessionIds }),
  };
}
