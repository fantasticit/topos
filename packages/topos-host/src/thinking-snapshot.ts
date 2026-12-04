import type { ResolvedModelProfile } from '@topos/core';
import { randomUUID } from 'node:crypto';
import type { QueuedInput } from './types.js';
import { resolveThinking, type ThinkingRequest } from '@topos/core/thinking';

export interface ThinkingSnapshot {
  readonly remoteModelId: string;
  readonly baseUrl: string;
  readonly request: ThinkingRequest | null;
}

/** 接收提交时固定身份、时刻、模型及思考参数；队列重投不重新构造。 */
export function snapshotInput(
  profile: ResolvedModelProfile,
  input: Pick<
    QueuedInput,
    | 'text'
    | 'sandboxMode'
    | 'preapproval'
    | 'inputId'
    | 'pluginPreparationComplete'
    | 'selectedModel'
    | 'modelGroupId'
    | 'imageAttachmentPaths'
    | 'imageAttachments'
  >,
  selected?: string,
): QueuedInput {
  return {
    ...input,
    id: input.inputId ?? randomUUID(),
    at: Date.now(),
    modelProfileId: profile.id,
    thinkingSnapshot: thinkingSnapshotOf(profile, selected),
  };
}

export function thinkingSnapshotOf(
  profile: ResolvedModelProfile,
  selected?: string,
): ThinkingSnapshot {
  return {
    remoteModelId: profile.remoteModelId,
    baseUrl: profile.baseUrl,
    request: resolveThinking(profile.thinking, selected) ?? null,
  };
}

export function thinkingForRun(
  profile: ResolvedModelProfile,
  snapshot?: ThinkingSnapshot,
): {
  thinking?: ThinkingRequest;
} {
  if (
    snapshot !== undefined &&
    snapshot.request !== null &&
    (snapshot.remoteModelId !== profile.remoteModelId || snapshot.baseUrl !== profile.baseUrl)
  ) {
    throw new Error('模型端点已变更，无法使用提交时的思考配置。请重新选择模型并发送。');
  }
  const request = snapshot === undefined ? resolveThinking(profile.thinking) : snapshot.request;
  return request === undefined || request === null ? {} : { thinking: request };
}
