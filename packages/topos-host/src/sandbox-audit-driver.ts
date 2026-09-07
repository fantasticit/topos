import type { RunDriver } from './types.js';

/** 所有宿主驱动实现共用的沙箱治理记账层。 */
export function withSandboxAudit(driver: RunDriver): RunDriver {
  return async (host, submit) => {
    await host.security.noteGovernance({
      type: 'sandbox.changed',
      workspaceId: host.sessions.require(submit.sessionId).workspaceId,
      sessionId: submit.sessionId,
      resourceKind: 'sandbox',
      actionSummary: '设置本次运行的沙箱模式',
      targetSummary: submit.sandboxMode,
    });
    return driver(host, submit);
  };
}
