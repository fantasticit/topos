import {
  deriveMessages,
  openSessionContext,
  readSystemConfig,
  type ModelMessage,
  type ModelProfile,
  type SessionEvent,
  type StoredRecord,
} from '@topos/core';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import { replaysReasoning } from '@topos/core/thinking';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { estimateContextTokens } from './estimate.js';
import { CONTEXT_USAGE_METHOD } from './usage-method.js';
import { COMPACTION_SUMMARY_EVENT } from './events.js';

export const CONTEXT_USAGE_METHODS = [CONTEXT_USAGE_METHOD] as const;
export const ASSUMED_CONTEXT_WINDOW = 1_000_000;

export type ContextUsagePart = 'system' | 'conversation' | 'tools' | 'injected';

export interface ContextUsageResult {
  readonly estimatedTokens: number;
  readonly limitTokens: number;
  readonly limitSource: 'configured' | 'assumed';
  readonly unsizedBlobs: number;
  readonly parts: readonly { readonly kind: ContextUsagePart; readonly estimatedTokens: number }[];
}

function partOf(message: ModelMessage): ContextUsagePart {
  switch (message.origin.sourceType) {
    case 'system.prompt':
      return 'system';
    case 'user.message':
    case 'assistant.message':
    case COMPACTION_SUMMARY_EVENT:
      return 'conversation';
    case 'tool.result':
      return 'tools';
    default:
      return 'injected';
  }
}

function estimateMessages(messages: readonly ModelMessage[], includeReasoning: boolean) {
  const totals: Record<ContextUsagePart, number> = {
    system: 0,
    conversation: 0,
    tools: 0,
    injected: 0,
  };
  let unsizedBlobs = 0;
  for (const message of messages) {
    const estimate = estimateContextTokens([message], includeReasoning);
    totals[partOf(message)] += estimate.estimatedTokens;
    unsizedBlobs += estimate.unsizedBlobs;
  }
  return { totals, unsizedBlobs };
}

function toolDefinitionTokens(value: unknown): number {
  if (!Array.isArray(value) || value.length === 0) {
    return 0;
  }
  return estimateContextTokens([
    { role: 'user', content: [{ kind: 'text', text: JSON.stringify(value) }] },
  ]).estimatedTokens;
}

function profileOf(
  profiles: readonly ModelProfile[],
  profileId: string | undefined,
  currentId: string | null,
): ModelProfile | undefined {
  const wanted = profileId ?? currentId ?? undefined;
  return wanted === undefined ? undefined : profiles.find((profile) => profile.id === wanted);
}

function latestRecord(
  records: readonly StoredRecord<SessionEvent>[],
  matches: (event: SessionEvent) => boolean,
): StoredRecord<SessionEvent> | undefined {
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index];
    if (record !== undefined && matches(record.value)) {
      return record;
    }
  }
  return undefined;
}

function requirePorts(context: PluginControlContext) {
  const workspaceContextOf = context.workspace?.contextOf;
  const listSessions = context.sessions?.list;
  if (
    context.runtime === undefined ||
    workspaceContextOf === undefined ||
    listSessions === undefined
  ) {
    throw new ControlError(
      'CONTEXT_RUNTIME_UNAVAILABLE',
      '当前宿主未提供上下文用量统计所需的运行时、工作区与会话能力。',
    );
  }
  return {
    runtime: context.runtime,
    workspaceContextOf,
    listSessions,
  };
}

async function readRecords(context: PluginControlContext, workspaceId: string, sessionId: string) {
  const ports = requirePorts(context);
  const workspace = await ports.workspaceContextOf(workspaceId);
  if (workspace.workspaceId !== workspaceId) {
    throw new ControlError(
      'CONTEXT_WORKSPACE_MISMATCH',
      '宿主返回的工作区与请求不一致，无法读取上下文用量。',
    );
  }
  const sessions = await ports.listSessions(workspaceId);
  if (
    !sessions.some(
      (candidate) => candidate.workspaceId === workspaceId && candidate.sessionId === sessionId,
    )
  ) {
    throw new ControlError(
      'CONTEXT_SESSION_NOT_FOUND',
      '找不到这条会话，或它不属于指定工作区。请刷新会话列表后重试。',
      { rpcCode: -32602 },
    );
  }
  const session = openSessionContext(workspace, { sessionId });
  try {
    return await session.log.records();
  } finally {
    session.dispose();
  }
}

async function contextUsage(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<ContextUsageResult> {
  const workspaceId = requiredString(params, 'workspaceId');
  const sessionId = requiredString(params, 'sessionId');
  const { runtime } = requirePorts(context);
  const records = await readRecords(context, workspaceId, sessionId);
  const latestModel = latestRecord(records, (event) => event.type === 'run.model');
  const runId = latestModel?.value.type === 'run.model' ? latestModel.value.runId : undefined;
  const history = deriveMessages(sessionId, records, {
    ...(runId === undefined ? {} : { audience: { runId } }),
  });
  const estimated = estimateMessages(
    history.messages,
    replaysReasoning(
      latestModel?.value.type === 'run.model' ? latestModel.value.thinking : undefined,
    ),
  );
  const latestTools = latestRecord(
    records,
    (event) => event.type === 'run.tools' && event.runId === runId,
  );
  const tools =
    latestTools?.value.type === 'run.tools' ? toolDefinitionTokens(latestTools.value.tools) : 0;
  estimated.totals.tools += tools;
  const modelDoc = (await readSystemConfig(runtime.docs)).models;
  const profile = profileOf(
    modelDoc.profiles,
    latestModel?.value.type === 'run.model' ? latestModel.value.profileId : undefined,
    modelDoc.currentId,
  );
  const configured = profile?.contextWindow;
  const parts = (Object.entries(estimated.totals) as [ContextUsagePart, number][]).map(
    ([kind, estimatedTokens]) => ({ kind, estimatedTokens }),
  );
  return {
    estimatedTokens: parts.reduce((total, part) => total + part.estimatedTokens, 0),
    limitTokens: configured ?? ASSUMED_CONTEXT_WINDOW,
    limitSource: configured === undefined ? 'assumed' : 'configured',
    unsizedBlobs: estimated.unsizedBlobs,
    parts,
  };
}

export const contextUsageControl = controlContribution(
  CONTEXT_USAGE_METHODS,
  async (context, _method, params) => contextUsage(context, params),
);
