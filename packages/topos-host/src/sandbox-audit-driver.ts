import type { ToposHost } from './host.js';
import type { RunSubmit } from './types.js';

/** 取得并发预算预留后、进入 driver 前记录本轮沙箱模式。 */
export async function noteSandboxGovernance(
  host: ToposHost,
  submit: Pick<RunSubmit, 'sessionId' | 'sandboxMode'>,
): Promise<void> {
  await host.security.noteGovernance({
    type: 'sandbox.changed',
    workspaceId: host.sessions.require(submit.sessionId).workspaceId,
    sessionId: submit.sessionId,
    resourceKind: 'sandbox',
    actionSummary: '设置本次运行的沙箱模式',
    targetSummary: submit.sandboxMode,
  });
}
