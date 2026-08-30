import type { PluginControlContext, PluginServiceResolver, SessionContext } from '@topos/core';
import { applyWorkOperation, createWorkStore } from '@topos/plugin-work';
import {
  AssetControlError,
  assetControlFacts,
  assetWorkspace,
  requiredAssetString,
} from '../control-facts.js';
import {
  collaborationHistory,
  enrichSubagentParticipants,
  listCollaborationParticipants,
  sendUserCollaborationMessage,
  type CollaborationIntent,
  type CollaborationParticipantView,
} from './collaboration.js';
import {
  SUBAGENT_COMMUNICATION_SERVICE,
  type CollaborationBroker,
} from './collaboration-broker.js';

export const COLLABORATION_CONTROL_METHODS = [
  'collaboration-list',
  'collaboration-history',
  'collaboration-send',
] as const;

interface SessionFacts {
  openSession(
    workspaceId: string,
    sessionId: string,
  ): Promise<{ context: SessionContext; services: PluginServiceResolver }>;
  catalog?(
    group: string,
    params: Readonly<Record<string, unknown>>,
  ): Promise<readonly { owner: string; items: unknown }[]>;
}

export async function runCommunicationControl(
  context: PluginControlContext,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const workspace = await assetWorkspace(context, params);
  const sessionId = requiredAssetString(params, 'sessionId');
  if (method === 'collaboration-history') {
    return collaborationHistory(workspace, sessionId);
  }
  const raw = assetControlFacts(context);
  if (!('openSession' in raw) || typeof raw.openSession !== 'function') {
    throw new AssetControlError('PLUGIN_ADAPTER_MISSING', '当前宿主没有提供会话作用域服务。');
  }
  const session = await (raw as typeof raw & SessionFacts).openSession(
    workspace.workspaceId,
    sessionId,
  );
  const broker = await session.services.resolve<CollaborationBroker>(
    SUBAGENT_COMMUNICATION_SERVICE,
  );
  if (method === 'collaboration-list') {
    const events = workspace.process.storage.createEventStore(workspace.scope.paths.work);
    const work = createWorkStore({
      session: { sessionId, streamId: `session-${sessionId}`, store: events },
      workspaceStore: events,
      applyOperation: applyWorkOperation,
    });
    const listed = enrichSubagentParticipants(
      await listCollaborationParticipants(workspace, sessionId, broker),
      await work.load(),
    );
    const displayed = await enrichCatalogParticipants(raw as typeof raw & SessionFacts, listed, {
      ...params,
      workspaceId: workspace.workspaceId,
    });
    return displayed.map((row) =>
      row.status === 'active' && !broker.available(row.participant.sessionId)
        ? { ...row, status: 'ended' as const }
        : row,
    );
  }
  if (method === 'collaboration-send') {
    return sendUserCollaborationMessage({
      workspace,
      sessionId,
      targetSessionId: requiredAssetString(params, 'targetSessionId'),
      body: requiredAssetString(params, 'body').trim(),
      intent: interventionIntentOf(requiredAssetString(params, 'intent')),
      id: requiredAssetString(params, 'messageId'),
      now: Date.now(),
      broker,
    });
  }
  throw new AssetControlError('UNKNOWN_METHOD', `未知方法 ${method}`);
}

async function enrichCatalogParticipants(
  facts: SessionFacts,
  participants: readonly CollaborationParticipantView[],
  params: Readonly<Record<string, unknown>>,
): Promise<readonly CollaborationParticipantView[]> {
  const catalogs = (await facts.catalog?.('collaboration-participants', params)) ?? [];
  const enriched = new Map<string, CollaborationParticipantView>();
  for (const catalog of catalogs) {
    if (!Array.isArray(catalog.items)) {
      throw new AssetControlError('INVALID_PARTICIPANT_CATALOG', '插件参与者目录不是列表。');
    }
    for (const value of catalog.items) {
      if (
        typeof value !== 'object' ||
        value === null ||
        !('participant' in value) ||
        typeof value.participant !== 'object' ||
        value.participant === null ||
        !('sessionId' in value.participant) ||
        typeof value.participant.sessionId !== 'string'
      ) {
        throw new AssetControlError('INVALID_PARTICIPANT_CATALOG', '插件参与者目录缺少会话标识。');
      }
      const id = value.participant.sessionId;
      const original = participants.find((row) => row.participant.sessionId === id);
      if (!original) {
        continue;
      }
      if (enriched.has(id)) {
        throw new AssetControlError(
          'PARTICIPANT_CATALOG_CONFLICT',
          '多个插件同时提供了参与者的展示信息。',
        );
      }
      enriched.set(id, {
        ...original,
        participant: { ...original.participant, ...value.participant },
      });
    }
  }
  return participants.map((row) => enriched.get(row.participant.sessionId) ?? row);
}

function interventionIntentOf(value: string): Exclude<CollaborationIntent, 'coordinate'> {
  if (
    value === 'adjust' ||
    value === 'context' ||
    value === 'progress' ||
    value === 'explain' ||
    value === 'redirect'
  ) {
    return value;
  }
  throw new AssetControlError('INVALID_PARAMS', '请选择有效的干预类型。');
}
