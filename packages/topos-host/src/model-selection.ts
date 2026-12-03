import type { DocStore } from '@topos/core';
import {
  acceptModelGroup,
  assertModelGroupInput,
  credentialBoundary,
  type AcceptedModelSelection,
} from './model-groups.js';
import { readModelDoc, transportPartsFor } from './model-doc.js';
import { modelError } from './model-management-values.js';
import type { ToposHost } from './host.js';
import type { QueuedInput } from './types.js';

export type ModelSelectionArgs = [profileId?: string, selection?: AcceptedModelSelection];

export async function assertInputModel(
  host: ToposHost,
  sessionId: string,
  input: Omit<QueuedInput, 'id' | 'at'>,
) {
  if (input.modelGroupId !== undefined && input.inputId !== undefined) {
    await assertModelGroupInput(host.process.docs, host.userId, {
      groupId: input.modelGroupId,
      inputId: input.inputId,
      sessionId,
      workspaceId: host.sessions.require(sessionId).workspaceId,
    });
  }
}

/** 准入后只读原快照；凭据仍来自当前认证边界，不保存凭据副本。 */
export async function selectedTransportParts(
  docs: DocStore,
  profileId?: string,
  selection?: AcceptedModelSelection,
) {
  if (selection === undefined) {
    return transportPartsFor(docs, profileId);
  }
  const doc = await readModelDoc(docs);
  if (
    profileId !== selection.profile.id ||
    credentialBoundary(doc, selection.profile.id) !== selection.credentialBoundary
  ) {
    return modelError('MODEL_SELECTION_STALE', '模型来源或认证设置已变化，请重新选择模型后发送。');
  }
  const current = await transportPartsFor(docs, profileId);
  return { profile: selection.profile, apiKey: current.apiKey };
}

/** 在插件认领之后采用组，认领者不被宿主模型选择阻塞。 */
export async function selectInputModel(
  host: ToposHost,
  sessionId: string,
  input: Omit<QueuedInput, 'id' | 'at'>,
) {
  if (input.modelGroupId === undefined) {
    return input;
  }
  if (input.inputId === undefined || input.pluginSubmission === true) {
    return modelError('INVALID_PARAMS', '模型组提交需要输入标识，并且只支持交互式任务。');
  }
  if (input.modelProfileId !== undefined) {
    return modelError('MODEL_SELECTION_CONFLICT', '任务已有模型约束，请使用该任务指定的模型。');
  }
  const selectedModel = await acceptModelGroup(
    host.process.docs,
    host.userId,
    {
      groupId: input.modelGroupId,
      inputId: input.inputId,
      sessionId,
      workspaceId: host.sessions.require(sessionId).workspaceId,
    },
    await readModelDoc(host.process.docs),
    (input.imageAttachmentPaths?.length ?? 0) > 0,
  );
  return { ...input, selectedModel, modelProfileId: selectedModel.profile.id };
}
