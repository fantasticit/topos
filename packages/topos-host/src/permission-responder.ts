/**
 * 权限应答通道：把一次审批变成界面上一张等着人点的卡片。主循环与插件执行方共用这一份。
 *
 * 三件事缺一不可：发帧、把会话置为等输入、把请求停在 `RequestHub` 上等应答。第四件是收卡：
 * 闸门不再等这次应答（已答、超时、中止）时会中止 `context.withdrawn`，这里据此把还停着的槽按取消
 * 兑现并广播最新的待答名单——否则超时之后卡片还摆着，点下去只会得到一个闸门早已不认的答复。
 * 已经答过的槽不在了，兑现是空操作，也不多发一次广播。
 */
import type { PermissionResponder } from '@topos/core';

import type { ToposHost } from './host.js';
import { permissionFrameRequest } from './permission-frame.js';

export interface PermissionResponderHooks {
  /** 卡片停好之后回报槽标识（插件执行方据此在收场时兑现它）。 */
  readonly parked?: ((approvalId: string) => void) | undefined;
}

export function hostPermissionResponder(
  host: ToposHost,
  sessionId: string,
  journal: ReturnType<ToposHost['journalOf']>,
  hooks: PermissionResponderHooks = {},
): PermissionResponder {
  return async (request, context) => {
    const frame = journal.request(context.approvalId, permissionFrameRequest(request));
    host.emitFrame(sessionId, frame);
    host.emitStatus(sessionId, 'needs-input');
    const answer = host.requests.parkPermission(sessionId, context.approvalId, request);
    hooks.parked?.(context.approvalId);
    context.withdrawn?.addEventListener(
      'abort',
      () => {
        host.answerRequest(sessionId, context.approvalId, {
          type: 'permission',
          decision: 'cancelled',
        });
      },
      { once: true },
    );
    return answer;
  };
}
