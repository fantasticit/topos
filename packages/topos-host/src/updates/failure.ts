/** 可恢复错误的稳定类别供桌面层选择操作；不包含凭据或底层异常。 */
export type UpdateErrorCode =
  | 'network'
  | 'rate-limit'
  | 'source-unavailable'
  | 'no-platform-asset'
  | 'verification'
  | 'invalid-response';
export class UpdateFailure extends Error {
  constructor(
    readonly code: UpdateErrorCode,
    message: string,
  ) {
    super(message);
  }
}
