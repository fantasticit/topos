/** 面向宿主验收与其他界面消费者的公开 transcript reducer 入口。 */
export {
  applyFrame,
  applyFrameWith,
  emptyTranscript,
  frameRunIdOf,
  mergeFrameBatch,
  seenKeyOf,
} from './features/conversation/model/transcript/transcript-model.js';
export type {
  GuiRow,
  TranscriptState,
} from './features/conversation/model/transcript/transcript-types.js';
