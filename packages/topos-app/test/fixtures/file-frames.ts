/**
 * 资料库插件两种命名空间帧的用例夹具（硬切 C3a）。`*FileFrame` 是解码后的形状（经逃生舱
 * 进转录）；信封里的原始帧要先过 `serverFrameOf` 解码，那一侧用 `publishedFileWireEvent`。
 */
import { PUBLISHED_FRAME_TYPE, SUPERSEDED_FRAME_TYPE } from '@/shared/lib/artifact-frames.js';

/** 类型别名而不是接口：既能当 `AgentEvent` 用，也能当各用例里的 `Record<string, unknown>` 用。 */
type FileFrameEvent = {
  readonly type: '$unknown';
  readonly unknownType: string;
  readonly payload: Readonly<Record<string, unknown>>;
};

export function publishedFileFrame(artifact: unknown): FileFrameEvent {
  return {
    type: '$unknown',
    unknownType: PUBLISHED_FRAME_TYPE,
    payload: { type: PUBLISHED_FRAME_TYPE, artifact },
  };
}

export function supersededFileFrame(id: string, by: string): FileFrameEvent {
  return {
    type: '$unknown',
    unknownType: SUPERSEDED_FRAME_TYPE,
    payload: { type: SUPERSEDED_FRAME_TYPE, id, by },
  };
}

/** 线上形状（未解码）：信封里的原始帧走 `serverFrameOf` 解码时用这一份。 */
export function publishedFileWireEvent(artifact: unknown): Readonly<Record<string, unknown>> {
  return { type: PUBLISHED_FRAME_TYPE, artifact };
}
