/** 后台 owner 的退出检查与短期冻结；未知状态必须返回阻止原因。 */
export interface BackgroundLifecycleParticipant {
  read(): Promise<readonly string[]>;
  prepare(): Promise<() => void>;
}
