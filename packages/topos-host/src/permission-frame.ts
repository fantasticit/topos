import type { PermissionRequest } from '@topos/core';

export function permissionFrameRequest(request: PermissionRequest): PermissionRequest {
  return {
    type: 'permission',
    violation: request.violation,
    ...(request.requester === undefined ? {} : { requester: request.requester }),
    ...(request.category === undefined ? {} : { category: request.category }),
    ...(request.command === undefined ? {} : { command: request.command }),
    ...(request.callId === undefined ? {} : { callId: request.callId }),
    ...(request.toolName === undefined ? {} : { toolName: request.toolName }),
    ...(request.toolTitle === undefined ? {} : { toolTitle: request.toolTitle }),
    ...(request.action === undefined ? {} : { action: request.action }),
    ...(request.userOnce === true ? { userOnce: true } : {}),
    ...(request.candidates === undefined ? {} : { candidates: request.candidates }),
    ...(request.approvalMode === undefined ? {} : { approvalMode: request.approvalMode }),
    ...(request.approvalModeSource === undefined
      ? {}
      : { approvalModeSource: request.approvalModeSource }),
    ...(request.effect === undefined ? {} : { effect: request.effect }),
    ...(request.target === undefined ? {} : { target: request.target }),
  };
}
