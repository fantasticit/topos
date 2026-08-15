/**
 * `src/view/` —— 协议帧与呈现意图之间的那层翻译。
 *
 * 它认识 `@topos/core/protocol`，也认识 `src/render/types.ts` 的视图词汇表，
 * 但**不认识 ink**：非交互模式、stdio 服务端、纯粹的测试进程都要用到它，
 * 而那些场景里根本没有终端。
 */
export {
  DETAIL_LIMIT,
  EMPTY_SUMMARY,
  isSuccessOutcome,
  runOutcomeOf,
  summarizeInput,
  translateEvent,
} from './translate.js';
export type { FrameAdmission, SessionView, SessionViewOptions } from './session-view.js';
export { createSessionView } from './session-view.js';
export type { RequestAdmission } from './requests.js';
export {
  admitRequest,
  boundaryViewOf,
  promptOutcomeOf,
  replyDetailOf,
  replyPayloadOf,
  unavailableReplyOf,
} from './requests.js';
