import type { AgentConfig, Tool } from '@topos/core';
import { memberStatusEvent } from '@topos/core/protocol';
import {
  createWorkSettler,
  dispatchKeyOf,
  workStoreFor,
  type WorkExecutorProvider,
  type WorkExecutorProviderContext,
  type WorkExecutorProviderHandle,
  type WorkItem,
  type WorkStore,
} from '@topos/plugin-work';

import { authorize } from './authority.js';
import { createMemberStarter } from './member.js';
import { MEMBER_ASSIGNEE_KIND, memberParamsOf } from './types.js';
import { teamConfigOf } from './runtime.js';
import type { MemberRegistry } from './member-registry.js';

function problem(config: Partial<AgentConfig>, message: string): void {
  config.events?.({
    type: 'notice',
    level: 'warn',
    code: 'topos.team.member-executor',
    message,
  });
}

function sameAssignee(left: WorkItem['assignee'], right: WorkItem['assignee']): boolean {
  return (
    dispatchKeyOf(left) === dispatchKeyOf(right) && memberParamsOf(left) === memberParamsOf(right)
  );
}

async function rollback(
  store: WorkStore,
  item: WorkItem,
  inFlight: () => readonly string[],
  reason: string,
): Promise<void> {
  if (inFlight().includes(item.id)) {
    return;
  }
  const current = (await store.load()).find((entry) => entry.id === item.id);
  if (current?.status !== 'in_progress' || !sameAssignee(current.assignee, item.assignee)) {
    return;
  }
  await store.apply([{ kind: 'update', id: item.id, status: 'failed', terminalReason: reason }]);
}

async function stillOwned(store: WorkStore, config: AgentConfig, item: WorkItem): Promise<boolean> {
  const team = teamConfigOf(config)?.config;
  const member = memberParamsOf(item.assignee);
  if (team === undefined || member === undefined) {
    return true;
  }
  const items = await store.load();
  if (!items.some((entry) => entry.id === item.id)) {
    return true;
  }
  return authorize(
    { team: team.name, role: 'member', member },
    { kind: 'update', id: item.id },
    { team, items },
  ).ok;
}

interface TeamExecutorState {
  config?: AgentConfig;
  tools?: readonly Tool[];
  disposed: boolean;
}

async function startMember(
  context: WorkExecutorProviderContext,
  runtime: ReturnType<typeof teamConfigOf>,
  state: TeamExecutorState,
  item: WorkItem,
  members: MemberRegistry,
): Promise<void> {
  if (state.disposed) {
    throw new Error('团队成员执行器已经释放。');
  }
  const execution = runtime?.execution;
  const experts = runtime?.experts;
  const config = state.config;
  const tools = state.tools;
  if (
    config === undefined ||
    tools === undefined ||
    runtime === undefined ||
    execution === undefined
  ) {
    throw new Error('本轮团队成员执行器尚未完成装配。');
  }
  if (experts === undefined) {
    const reason = '本轮未提供可用的 Agent 来源，该项从未开始执行';
    const store = workStoreFor(context.run, config);
    if (store !== undefined) {
      void rollback(store, item, () => members.inFlight().map((entry) => entry.workId), reason)
        .then(() =>
          problem(
            config,
            `工作项 ${item.id} 未能启动，已记为失败。请在「任务列表」中确认后重新指派或重试。`,
          ),
        )
        .catch((error: unknown) =>
          problem(config, error instanceof Error ? error.message : String(error)),
        );
    }
    throw new Error(reason);
  }
  const starter = createMemberStarter(context.run, config, {
    members,
    inheritedTools: tools,
    experts,
    ...(execution.delegate === undefined ? {} : { delegate: execution.delegate }),
    ...(execution.instructions === undefined ? {} : { instructions: execution.instructions }),
    ...(runtime.extraWritableRoots === undefined
      ? {}
      : { extraWritableRoots: runtime.extraWritableRoots }),
  });
  let started;
  try {
    started = await starter(item, { emit: config.events ?? (() => {}) });
  } catch (error) {
    const member = memberParamsOf(item.assignee);
    if (member !== undefined && member !== '') {
      config.events?.(
        memberStatusEvent({
          member,
          workItemId: item.id,
          status: 'failed',
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
    }
    throw error;
  }
  void started.done
    .then(async (settled) => {
      const store = workStoreFor(context.run, config);
      if (store === undefined) {
        return;
      }
      if (!(await stillOwned(store, config, item))) {
        const member = memberParamsOf(item.assignee) ?? '原负责人';
        problem(
          config,
          `成员「${member}」已完成工作项 ${item.id}，但该项已改由其他负责人执行，结果未写回。`,
        );
        return;
      }
      await createWorkSettler({
        store,
        ...(config.events === undefined ? {} : { emit: config.events }),
        onRejected: (rejection) => problem(config, rejection.message),
      }).settleMember(item.id, settled);
    })
    .catch((error: unknown) =>
      problem(config, error instanceof Error ? error.message : String(error)),
    );
}

function createTeamExecutorHandle(
  context: WorkExecutorProviderContext,
  members: MemberRegistry,
): WorkExecutorProviderHandle {
  const state: TeamExecutorState = { disposed: false };
  const runtime = teamConfigOf(context.config);
  return {
    executors: {
      [MEMBER_ASSIGNEE_KIND]: {
        start: (item: WorkItem) => startMember(context, runtime, state, item, members),
        cancel(item: WorkItem, reason: string) {
          members.cancel(item.id, reason);
        },
      },
    },
    ready(agent: { readonly tools: readonly Tool[] }, attachedConfig: AgentConfig) {
      state.config = attachedConfig;
      state.tools = agent.tools;
    },
    dispose() {
      state.disposed = true;
    },
  };
}

/** Team 对 Work executor slot 的消费值；成员执行器的唯一所有者。 */
export function createTeamWorkExecutorProvider(
  membersFor: (run: WorkExecutorProviderContext['run']) => MemberRegistry | undefined,
): WorkExecutorProvider {
  return Object.freeze({
    create(context: WorkExecutorProviderContext) {
      const members = membersFor(context.run);
      if (members === undefined) {
        throw new Error('团队成员执行器没有可用的会话名册。');
      }
      return createTeamExecutorHandle(context, members);
    },
  });
}
