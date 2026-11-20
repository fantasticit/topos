import { openSessionLog, type AgentConfig, type Tool } from '@topos/core';
import { memberFrameOf, memberStatusEvent } from './protocol/member-frames.js';
import {
  createWorkSettler,
  workStoreFor,
  type WorkExecutorProvider,
  type WorkExecutorProviderContext,
  type WorkExecutorProviderHandle,
  type WorkItem,
  type WorkStore,
} from '@topos/plugin-work';

import { createMemberStarter } from './member.js';
import { memberOfRef } from './member-ref.js';
import { MEMBER_ASSIGNEE_KIND, memberParamsOf } from './types.js';
import { teamConfigOf, teamWorkContribution, type TeamRuntimeConfig } from './runtime.js';
import type { MemberRegistry } from './member-registry.js';
import { sameTeamWorkAttempt } from './work-attempt.js';
import { withMemberCards } from './member-card-store.js';
import { memberHistoryEventOf } from './member-history.js';

function problem(config: Partial<AgentConfig>, message: string): void {
  config.events?.({
    type: 'notice',
    level: 'warn',
    code: 'topos.team.member-executor',
    message,
  });
}

async function stillOwned(store: WorkStore, item: WorkItem): Promise<boolean> {
  const current = (await store.load()).find((entry) => entry.id === item.id);
  return current !== undefined && sameTeamWorkAttempt(current, item);
}

interface TeamExecutorState {
  config?: AgentConfig;
  tools?: readonly Tool[];
  disposed: boolean;
}

function hasMatchingMember(
  members: MemberRegistry,
  team: string | undefined,
  item: WorkItem,
): boolean {
  const member = memberParamsOf(item.assignee);
  const ref = item.assignee.kind === 'extension' ? item.assignee.ref : undefined;
  const identity = ref === undefined ? undefined : memberOfRef(ref);
  return (
    team !== undefined &&
    member !== undefined &&
    identity?.team === team &&
    identity.member === member &&
    members.matches(item)
  );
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
    throw new Error('本轮未提供可用的 Agent 来源，该项从未开始执行');
  }
  const starter = createMemberStarter(context.run, config, {
    members,
    inheritedTools: tools,
    experts,
    ...(execution.delegate === undefined ? {} : { delegate: execution.delegate }),
    ...(execution.instructions === undefined ? {} : { instructions: execution.instructions }),
    ...(runtime.extraWritableRootsByMode === undefined
      ? {}
      : { extraWritableRootsByMode: runtime.extraWritableRootsByMode }),
  });
  /*
   * 成员帧照发，随后发这一位的整张成员卡（实时卡实例，design §23.22）；卡按会话记底稿，团队名进卡
   * 供界面读黑板。
   */
  const session = context.run.session;
  const member = memberParamsOf(item.assignee);
  const emit = withMemberCards(
    config.events ?? (() => {}),
    session.sessionId,
    runtime.config.name,
    /*
     * 收尾时封存一张历史卡进团长会话日志（`member-history.ts`）：实时卡不进日志，重开会话靠它还原。
     * 另开一份日志句柄写——这一位可能比团长那一轮活得久，那一轮的会话上下文那时已经收场。
     */
    (card) => {
      void openSessionLog({ store: session.workspace.events, sessionId: session.sessionId })
        .append([memberHistoryEventOf(card)])
        .catch(() => undefined);
    },
    item.requiresOutput === true && member ? { member, workItemId: item.id } : undefined,
  );
  let started;
  try {
    started = await starter(item, { emit });
  } catch (error) {
    if (member !== undefined && member !== '') {
      emit(
        memberFrameOf(
          memberStatusEvent({
            member,
            workItemId: item.id,
            status: 'failed',
            reason: error instanceof Error ? error.message : String(error),
          }),
        ),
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
      if (!(await stillOwned(store, item))) {
        problem(
          config,
          `成员「${member ?? '原负责人'}」已完成工作项 ${item.id}，但该项已改由其他负责人执行，结果未写回。`,
        );
        return;
      }
      await createWorkSettler({
        store,
        ...(config.events === undefined ? {} : { emit: config.events }),
        onRejected: (rejection) => problem(config, rejection.message),
      }).settleMember(item, settled);
    })
    .catch((error: unknown) =>
      problem(config, error instanceof Error ? error.message : String(error)),
    );
}

function createTeamExecutorHandle(
  context: WorkExecutorProviderContext,
  members: MemberRegistry,
  runtime: TeamRuntimeConfig,
): WorkExecutorProviderHandle {
  const state: TeamExecutorState = { disposed: false };
  return {
    executors: {
      [MEMBER_ASSIGNEE_KIND]: {
        start: (item: WorkItem) => startMember(context, runtime, state, item, members),
        isRunning: (item: WorkItem) => hasMatchingMember(members, runtime?.config.name, item),
        cancel(item: WorkItem, reason: string) {
          if (hasMatchingMember(members, runtime?.config.name, item)) {
            members.cancel(item.id, reason);
          }
        },
      },
    },
    coordination: teamWorkContribution(runtime),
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
      const runtime = teamConfigOf(context.config);
      if (runtime === undefined) {
        return { executors: {}, dispose() {} };
      }
      const members = membersFor(context.run);
      if (members === undefined) {
        throw new Error('团队成员执行器没有可用的会话名册。');
      }
      return createTeamExecutorHandle(context, members, runtime);
    },
  });
}
