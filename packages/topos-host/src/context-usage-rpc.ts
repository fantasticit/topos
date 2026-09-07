import {
  deriveMessages,
  type ModelMessage,
  type ModelProfile,
  type SessionEvent,
  type StoredRecord,
} from '@topos/core';
import { estimateContextTokens } from '@topos/plugin-context';
import { replaysReasoning } from '@topos/core/thinking';

import { ASSUMED_CONTEXT_WINDOW } from './context-config.js';
import type { ToposHost } from './host.js';
import { readModelDoc } from './model-doc.js';
import { readSessionLog } from './session-logs.js';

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
    case 'compaction.summary':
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

export async function contextUsage(
  host: ToposHost,
  input: { readonly workspaceId: string; readonly sessionId: string },
): Promise<ContextUsageResult> {
  const records = await readSessionLog(host, input.workspaceId, input.sessionId);
  const latestModel = latestRecord(records, (event) => event.type === 'run.model');
  const runId = latestModel?.value.type === 'run.model' ? latestModel.value.runId : undefined;
  const history = deriveMessages(input.sessionId, records, {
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
  const modelDoc = await readModelDoc(host.process.docs);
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
