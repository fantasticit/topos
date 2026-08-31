import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  activateKernelPluginDefinition,
  applyKernelPluginRuntimeContexts,
  beginRun,
  createAgent,
  createKernelPluginRegistry,
  createKernelPluginScopeManager,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type AgentEvent,
  type ModelTransport,
} from '@topos/core';
import { WORK_BUILTIN_PLUGIN, workStoreFor } from '@topos/plugin-work';
import { SUBAGENT_BUILTIN_PLUGIN } from '@topos/plugin-subagent';
import { describe, expect, it } from 'vitest';
import { TEAM_BUILTIN_PLUGIN } from '@/node/builtin-plugin';
import { createNodeTeamSource } from '@/node/source';
import { TEAM_MEMBERS_SERVICE, type SessionMemberService } from '@/node/session-members';

describe('团队插件真实执行接线', () => {
  it.each(['session', 'interrupt'] as const)(
    '真实成员执行保持跨运行续存，并在 %s 边界等待取消清理',
    async (boundary) => {
      const home = await mkdtemp(path.join(os.tmpdir(), 'topos-team-runtime-wire-'));
      let arrived!: () => void;
      const entered = new Promise<void>((resolve) => {
        arrived = resolve;
      });
      let cancelled!: () => void;
      const aborted = new Promise<void>((resolve) => {
        cancelled = resolve;
      });
      let release!: () => void;
      const barrier = new Promise<void>((resolve) => {
        release = resolve;
      });
      const model: ModelTransport = {
        id: 'wire',
        async *stream(_request, context) {
          arrived();
          await new Promise<void>((resolve) =>
            context.signal?.addEventListener(
              'abort',
              () => {
                cancelled();
                resolve();
              },
              { once: true },
            ),
          );
          await barrier;
          yield { type: 'stop', reason: 'end_turn' };
          yield {
            type: 'usage',
            usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
          };
        },
      };
      const process = createProcessContext({ home, transport: model });
      const workspace = await openWorkspaceContext(process, {
        userId: 'local',
        workspaceId: 'default',
        createIfMissing: true,
      });
      await process.docs.write(
        path.join(workspace.scope.paths.experts, 'worker.json'),
        JSON.stringify({ name: 'worker', description: 'Review', tools: ['Read'] }),
      );
      await createNodeTeamSource({ dir: workspace.scope.paths.teams }).save?.('review', {
        name: 'review',
        description: 'Review',
        leader: 'leader',
        charter: 'Review',
        members: [{ name: 'member', expert: 'worker' }],
      });
      const session = openSessionContext(workspace, { sessionId: 'one' });
      const controller = new AbortController();
      const run = beginRun(session, { runId: 'first', signal: controller.signal });
      const next = beginRun(session, { runId: 'second' });
      const registry = createKernelPluginRegistry();
      await activateKernelPluginDefinition(registry, WORK_BUILTIN_PLUGIN, {
        provenance: 'builtin',
      });
      await activateKernelPluginDefinition(registry, SUBAGENT_BUILTIN_PLUGIN, {
        provenance: 'builtin',
      });
      await activateKernelPluginDefinition(registry, TEAM_BUILTIN_PLUGIN, {
        provenance: 'builtin',
      });
      const scopes = createKernelPluginScopeManager(registry);
      const events: AgentEvent[] = [];
      try {
        const scope = await scopes.open(run);
        const config = await applyKernelPluginRuntimeContexts(
          registry.runtimeContexts,
          run,
          {
            modelName: 'wire',
            deploymentMode: 'read-only',
            requiredEnforcement: 'partial',
            events: (event) => events.push(event),
          },
          {
            scope,
            onDispose: scope.onDispose,
            assets: async () => ({
              packages: [],
              experts: workspace.experts,
              selection: { kind: 'team', id: 'review' },
            }),
            daemonHealth: () => ({
              state: 'running',
              reason: 'healthy',
              supervision: 'platform',
              lastScheduledEpochMs: 1,
              pid: 1,
            }),
          },
        );
        const agent = createAgent(run, config);
        const create = agent.tools.find((tool) => tool.name === 'work_create');
        const update = agent.tools.find((tool) => tool.name === 'work_update');
        if (create === undefined || update === undefined) {
          throw new Error('工作项工具未安装。');
        }
        expect(
          await create.execute(
            { id: 'w', title: 'Review', assignee: 'member', member: 'member' },
            agent.toolContext,
          ),
        ).toMatchObject({ ok: true });
        expect(
          await update.execute({ id: 'w', status: 'in_progress' }, agent.toolContext),
        ).toMatchObject({ ok: true });
        await entered;
        const members = await scope.resolve<SessionMemberService>(TEAM_MEMBERS_SERVICE);
        if (boundary === 'interrupt') {
          controller.abort('用户中止本次运行。');
          await aborted;
          expect(members.pool.of('one').inFlight()).toHaveLength(0);
        } else {
          await scopes.release(run);
          run.dispose();
          expect(members.pool.of('one').inFlight()).toHaveLength(1);
          expect(await (await scopes.open(next)).resolve(TEAM_MEMBERS_SERVICE)).toBe(members);
          await scopes.release(next);
          next.dispose();
        }
        let finished = false;
        const closing = scopes.release(session).then(() => {
          finished = true;
        });
        await Promise.race([
          aborted,
          closing.then(() => {
            throw new Error('没有等待成员取消。');
          }),
        ]);
        expect(finished).toBe(false);
        release();
        await closing;
        expect(events.some((event) => event.type === 'member.started')).toBe(true);
        expect(
          (await workStoreFor(run, config)?.load())?.find((item) => item.id === 'w')?.status,
        ).toBe('cancelled');
      } finally {
        release();
        await scopes.dispose();
        registry.dispose();
        run.dispose();
        next.dispose();
        session.dispose();
        workspace.dispose();
        process.dispose();
        await rm(home, { recursive: true, force: true });
      }
    },
  );
});
