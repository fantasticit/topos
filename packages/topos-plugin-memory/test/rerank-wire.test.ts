import { afterEach, expect, it, vi } from 'vitest';
import {
  AGENT_PRE_STEP,
  EMPTY_MODEL_DOC,
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  selectModelBinding,
  upsertModelChannel,
  upsertModelProfile,
  type AgentConfig,
} from '@topos/core';
import { createAuxiliaryModelBindingAccess } from '@topos/plugin-node-api';
import { dropHome, makeHome } from '@topos/core/testing';
import { createMemoryProposalOwner } from '@/proposal-owner.js';
import { MEMORY_RUN_INTERCEPTORS } from '@/register.js';
import { MEMORY_CONFIG_KEY, type MemoryConfig } from '@/runtime.js';
import { MEMORY_RERANK_MODEL_SLOT } from '@/model-slots.js';
import { MEMORY_CONTEXT_EVENT, type MemoryContextEvent } from '@/events.js';

const homes: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(homes.splice(0).map(dropHome));
});

it('保存的重排绑定经 owner 与真实注入拦截器影响本轮落盘快照，后续步骤复用', async () => {
  const home = await makeHome('memory-rerank-wire');
  homes.push(home);
  const process = createProcessContext({ home });
  const workspace = await openWorkspaceContext(process, { userId: 'u', workspaceId: 'w' });
  const session = openSessionContext(workspace, { sessionId: 's' });
  const run = beginRun(session, { runId: 'r' });
  const channel = upsertModelChannel(
    EMPTY_MODEL_DOC,
    {
      id: 'local',
      displayName: '本地',
      protocol: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:4010/v1',
      auth: 'none',
    },
    '',
  );
  const profile = upsertModelProfile(channel, {
    id: 'rank',
    channelId: 'local',
    remoteModelId: 'ranker',
    displayName: '排序模型',
    purpose: 'rerank',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'rerank' },
    fillUsage: [],
  });
  const doc = selectModelBinding(profile, MEMORY_RERANK_MODEL_SLOT.key, 'rank')!;
  const owner = createMemoryProposalOwner();
  const materialized = await owner.run.materialize({
    workspace,
    model: {},
    policy: {},
    experts: {} as never,
    expertPackages: [],
    auxiliaryModels: createAuxiliaryModelBindingAccess(
      doc,
      () => {
        throw new Error('自有协议不构造主模型传输');
      },
      new Set(owner.run.auxiliaryModelSlots),
    ),
  });
  const attached = await owner.run.attach!({
    run,
    config: { extensions: materialized.extensions },
    environment: {},
    input: {} as never,
    events: vi.fn(),
  });
  const memory = attached.config.extensions![MEMORY_CONFIG_KEY] as MemoryConfig;
  await memory.repository!.create({
    id: 'a',
    text: '部署部署部署',
    scope: 'user',
    recall: 'relevant',
    source: 'user',
  });
  await memory.repository!.create({
    id: 'b',
    text: '部署测试',
    scope: 'user',
    recall: 'relevant',
    source: 'user',
  });
  const fetchMock = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          results: [
            { index: 0, relevance_score: 0.1 },
            { index: 1, relevance_score: 0.9 },
          ],
        }),
      ),
  );
  vi.stubGlobal('fetch', fetchMock);
  const dispose = MEMORY_RUN_INTERCEPTORS[0]!.attach({
    run,
    config: attached.config as AgentConfig,
    cache: undefined,
  });
  for (const stepIndex of [0, 1]) {
    await process.registry.events.run(
      AGENT_PRE_STEP,
      {
        runId: 'r',
        sessionId: 's',
        turnIndex: 0,
        stepIndex,
        claim: { inputs: stepIndex === 0 ? [{ type: 'user.message', text: '部署' }] : [] },
        owesTools: stepIndex > 0,
      },
      async () => ({ kind: 'proceed' as const, claim: { inputs: [] } }),
    );
  }
  const snapshots = (await session.log.records())
    .map((x) => x.value)
    .filter(
      (x): x is MemoryContextEvent => x.type === 'extension' && x.extType === MEMORY_CONTEXT_EVENT,
    );
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(snapshots).toHaveLength(1);
  expect(snapshots[0]!.payload.records.map((x) => x.id)).toEqual(['b', 'a']);
  expect(snapshots[0]!.payload.records[0]!.reasons).toContain('rerank');
  expect(snapshots[0]!.payload.fallback).toEqual([]);
  expect(JSON.stringify(snapshots)).not.toContain('apiKey');
  dispose?.();
  attached.close();
  run.dispose();
});
