import { randomUUID } from 'node:crypto';
import {
  currentModelProfile,
  isModelCompatible,
  MAIN_MODEL_REQUIREMENTS,
  userDocKey,
  type DocStore,
  type ModelProfileDoc,
  type ResolvedModelProfile,
  validateModelProfile,
} from '@topos/core';
import { resolveThinking } from '@topos/core/thinking';
import { digest, exclusive, modelError, record, text, integer } from './model-management-values.js';
import { readModelSettings, type ModelGroup } from './model-settings.js';
import { modelSourceSnapshot } from './model-sources.js';

export interface ModelGroupCursor {
  readonly revision?: number;
  readonly lastProfileId?: string;
  readonly scores?: Readonly<Record<string, number>>;
}

export interface ModelGroupPick {
  readonly outcome: 'routed' | 'missing' | 'unavailable';
  readonly profileId: string | null;
  readonly scores: Record<string, number>;
  readonly trace: readonly {
    readonly profileId: string;
    readonly reason:
      'selected' | 'standby' | 'disabled' | 'missing' | 'incompatible' | 'credential';
  }[];
}

function memberReason(member: ModelGroup['members'][number], doc: ModelProfileDoc) {
  const profile = doc.profiles.find((one) => one.id === member.profileId);
  if (!member.enabled) {
    return 'disabled' as const;
  }
  if (profile === undefined || !doc.channels.some((one) => one.id === profile.channelId)) {
    return 'missing' as const;
  }
  if (!isModelCompatible(profile, MAIN_MODEL_REQUIREMENTS)) {
    return 'incompatible' as const;
  }
  return currentModelProfile({ ...doc, currentId: profile.id }) === null
    ? ('credential' as const)
    : null;
}

/** 纯预览；只有采用者负责保存返回的分值。 */
export function pickModelGroup(
  group: ModelGroup,
  doc: ModelProfileDoc,
  cursor: ModelGroupCursor = {},
  preferImage = false,
): ModelGroupPick {
  const candidates = group.members.map((member) => ({
    ...member,
    reason: memberReason(member, doc),
  }));
  const available = candidates.filter((one) => one.reason === null);
  const withImage = preferImage
    ? available.filter((one) =>
        doc.profiles
          .find((profile) => profile.id === one.profileId)
          ?.inputModalities.includes('image'),
      )
    : [];
  const eligible = withImage.length === 0 ? available : withImage;
  const scores: Record<string, number> = { ...(cursor.scores ?? {}) };
  let selected = eligible[0];
  if (group.strategy === 'rotate') {
    const last = group.members.findIndex((one) => one.profileId === cursor.lastProfileId);
    selected =
      eligible.find(
        (one) =>
          group.members.indexOf(
            group.members.find((member) => member.profileId === one.profileId)!,
          ) > last,
      ) ?? eligible[0];
  } else if (group.strategy === 'weighted') {
    let total = 0;
    for (const one of eligible) {
      scores[one.profileId] = (scores[one.profileId] ?? 0) + one.weight;
      total += one.weight;
      if (selected === undefined || scores[one.profileId]! > scores[selected.profileId]!) {
        selected = one;
      }
    }
    if (selected !== undefined) {
      scores[selected.profileId] = scores[selected.profileId]! - total;
    }
  }
  return {
    outcome: selected === undefined ? 'unavailable' : 'routed',
    profileId: selected?.profileId ?? null,
    scores,
    trace: candidates.map((one) => ({
      profileId: one.profileId,
      reason: one.reason ?? (one.profileId === selected?.profileId ? 'selected' : 'standby'),
    })),
  };
}

export interface ModelGroupRequest {
  readonly groupId: string;
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly inputId: string;
}

function validateRequest(request: ModelGroupRequest) {
  if (Object.values(request).some((value) => text(value) !== value)) {
    modelError('INVALID_PARAMS', '模型选择的输入标识无效，请重新发送。');
  }
}

export interface AcceptedModelSelection {
  readonly at: number;
  readonly trace: ModelGroupPick['trace'];
  readonly source: { readonly sourceKey: string; readonly sourceTitle: string };
  readonly decisionId: string;
  readonly groupId: string;
  readonly groupRevision: number;
  readonly profile: ResolvedModelProfile;
  readonly credentialBoundary: string;
  readonly thinkingValue?: string;
}

interface GroupState {
  version: 1;
  cursors: Record<string, ModelGroupCursor>;
  inputs: Record<string, AcceptedModelSelection>;
  sessions: Record<string, AcceptedModelSelection>;
}

function inputScope(key: string) {
  const value: unknown = JSON.parse(key);
  if (!Array.isArray(value) || value.length !== 3) {
    throw new TypeError('scope');
  }
  return [text(value[0]), text(value[1]), text(value[2])] as const;
}

async function readState(docs: DocStore, userId: string): Promise<GroupState> {
  const raw = await docs.read(userDocKey(userId, 'model-group-state.json'));
  if (raw === null) {
    return { version: 1, cursors: {}, inputs: {}, sessions: {} };
  }
  try {
    const state = record(JSON.parse(raw));
    if (state.version !== 1) {
      throw new TypeError('version');
    }
    for (const value of Object.values(record(state.cursors))) {
      const cursor = record(value);
      integer(cursor.revision, 1);
      text(cursor.lastProfileId);
      for (const score of Object.values(record(cursor.scores))) {
        if (typeof score !== 'number' || !Number.isSafeInteger(score)) {
          throw new TypeError('score');
        }
      }
    }
    for (const key of Object.keys(record(state.inputs))) {
      inputScope(key);
    }
    record(state.sessions);
    for (const selection of [
      ...Object.values(state.inputs as object),
      ...Object.values(state.sessions as object),
    ]) {
      const one = record(selection);
      text(one.decisionId);
      text(one.groupId);
      integer(one.groupRevision, 1);
      integer(one.at);
      const source = record(one.source);
      text(source.sourceKey);
      text(source.sourceTitle);
      if (
        typeof one.credentialBoundary !== 'string' ||
        !/^[a-f0-9]{64}$/.test(one.credentialBoundary) ||
        !Array.isArray(one.trace)
      ) {
        throw new TypeError('selection');
      }
      validateModelProfile(record(one.profile) as unknown as ResolvedModelProfile);
    }
    return state as unknown as GroupState;
  } catch {
    return modelError(
      'MODEL_GROUP_STATE_DAMAGED',
      '模型组选用记录无法读取，原文件已保留。请恢复记录后重试。',
    );
  }
}

function cursorOf(state: GroupState, group: ModelGroup): ModelGroupCursor {
  const cursor = state.cursors[group.id];
  return cursor?.revision === group.revision ? cursor : {};
}

/** 重启后的去重也校验已采用的组，不能把同一输入悄悄解释为另一组。 */
export async function assertModelGroupInput(
  docs: DocStore,
  userId: string,
  request: ModelGroupRequest,
): Promise<void> {
  validateRequest(request);
  const state = await readState(docs, userId);
  const prior =
    state.inputs[JSON.stringify([request.workspaceId, request.sessionId, request.inputId])];
  if (prior !== undefined && prior.groupId !== request.groupId) {
    modelError('MODEL_INPUT_CONFLICT', '该输入已采用其他模型组，请重新发送。');
  }
}

/** 最近采用记录只投影公开事实，不把档案快照或认证摘要交给渲染端。 */
export async function recentModelGroupSelections(
  docs: DocStore,
  userId: string,
  workspaceId?: string,
  sessionId?: string,
) {
  const state = await readState(docs, userId);
  const seen = new Set<string>();
  const decisions = Object.entries(state.inputs)
    .reverse()
    .flatMap(([key, selected]) => {
      const [workspace, session] = inputScope(key);
      if (
        (workspaceId !== undefined && workspace !== workspaceId) ||
        (sessionId !== undefined && session !== sessionId) ||
        seen.has(selected.decisionId)
      ) {
        return [];
      }
      seen.add(selected.decisionId);
      return [
        {
          decisionId: selected.decisionId,
          groupId: selected.groupId,
          groupRevision: selected.groupRevision,
          at: selected.at,
          workspaceId: workspace,
          sessionId: session,
          profileId: selected.profile.id,
          source: selected.source,
          trace: selected.trace,
        },
      ];
    });
  return { decisions: decisions.sort((left, right) => right.at - left.at).slice(0, 100) };
}

export async function previewModelGroup(
  docs: DocStore,
  userId: string,
  groupId: string,
  doc: ModelProfileDoc,
): Promise<ModelGroupPick> {
  const group = (await readModelSettings(docs, userId)).groups.find((one) => one.id === groupId);
  if (group === undefined) {
    return { outcome: 'missing', profileId: null, scores: {}, trace: [] };
  }
  return pickModelGroup(group, doc, cursorOf(await readState(docs, userId), group));
}

export function credentialBoundary(doc: ModelProfileDoc, profileId: string): string {
  const profile = doc.profiles.find((one) => one.id === profileId);
  const channel = doc.channels.find((one) => one.id === profile?.channelId);
  return digest([
    channel?.id,
    channel?.providerId ?? 'custom',
    channel?.protocol,
    channel?.baseUrl,
    channel?.auth,
    doc.channelSecrets[channel?.id ?? ''] ?? '',
  ]);
}

function accepted(
  group: ModelGroup,
  pick: ModelGroupPick,
  doc: ModelProfileDoc,
): AcceptedModelSelection {
  const resolved = currentModelProfile({ ...doc, currentId: pick.profileId });
  if (resolved === null) {
    return modelError('MODEL_GROUP_UNAVAILABLE', '模型组没有可用模型，请检查来源或重新选择。');
  }
  // 只存非秘密快照；凭据在运行时经认证边界重新解析。
  const profile = structuredClone(resolved.profile);
  delete (profile as { extensions?: unknown }).extensions;
  delete (profile as { knowledge?: unknown }).knowledge;
  let thinkingValue: string | undefined;
  if (group.thinkingValue !== undefined) {
    try {
      if (resolveThinking(profile.thinking, group.thinkingValue) !== undefined) {
        thinkingValue = group.thinkingValue;
      }
    } catch {
      thinkingValue = undefined;
    }
  }
  return {
    source: modelSourceSnapshot(doc, profile.id)!,
    at: Date.now(),
    trace: pick.trace,
    decisionId: randomUUID(),
    groupId: group.id,
    groupRevision: group.revision,
    profile,
    credentialBoundary: credentialBoundary(doc, profile.id),
    ...(thinkingValue === undefined ? {} : { thinkingValue }),
  };
}

export async function acceptModelGroup(
  docs: DocStore,
  userId: string,
  request: ModelGroupRequest,
  doc: ModelProfileDoc,
  preferImage = false,
): Promise<AcceptedModelSelection> {
  validateRequest(request);
  const key = userDocKey(userId, 'model-group-state.json');
  return exclusive(docs, key, async () => {
    const state = await readState(docs, userId);
    const inputKey = JSON.stringify([request.workspaceId, request.sessionId, request.inputId]);
    const prior = state.inputs[inputKey];
    if (prior !== undefined) {
      if (prior.groupId !== request.groupId) {
        return modelError('MODEL_INPUT_CONFLICT', '该输入已使用其他模型组，请使用新的输入标识。');
      }
      return prior;
    }
    const group = (await readModelSettings(docs, userId)).groups.find(
      (one) => one.id === request.groupId,
    );
    if (group === undefined) {
      return modelError('MODEL_GROUP_MISSING', '模型组已移除，请重新选择模型。');
    }
    const sessionKey = JSON.stringify([request.workspaceId, request.sessionId]);
    const pinned = state.sessions[sessionKey];
    const inPinnedGroup = group.reselection === 'session' && pinned?.groupId === group.id;
    const pick = pickModelGroup(group, doc, cursorOf(state, group), preferImage);
    const usePinned =
      inPinnedGroup &&
      (!preferImage ||
        pinned.profile.inputModalities.includes('image') ||
        !doc.profiles
          .find((profile) => profile.id === pick.profileId)
          ?.inputModalities.includes('image'));
    const result = usePinned ? pinned : accepted(group, pick, doc);
    state.inputs[inputKey] = result;
    if (!inPinnedGroup || usePinned) {
      state.sessions[sessionKey] = result;
    }
    if (!usePinned) {
      state.cursors[group.id] = {
        revision: group.revision,
        lastProfileId: result.profile.id,
        scores: pick.scores,
      };
    }
    await docs.write(key, JSON.stringify(state));
    return result;
  });
}
