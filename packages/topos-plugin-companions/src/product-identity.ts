import type { State } from './types.js';
const REQUEST_ID = 'default-companion-v1';
/** 默认请求或内建来源确定身份，绝不按用户命名或列表首项判断。 */
export function primaryCompanionId(state: State): string | undefined {
  if (state.primaryCompanionId) {
    return state.primaryCompanionId;
  }
  const requested = state.requests[`create:${REQUEST_ID}`]?.result as { id?: string } | undefined;
  return requested?.id ?? state.companions.find((one) => one.builtin)?.id;
}
