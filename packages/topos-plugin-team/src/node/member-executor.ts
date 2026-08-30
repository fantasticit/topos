import type { AgentExtension } from '@topos/core';
import { createWorkSettler, workStoreFor, type WorkExecutionHandle } from '@topos/plugin-work';
import { createMemberStarter } from '../member.js';
import { MEMBER_ASSIGNEE_KIND } from '../types.js';
import { settleGuard } from './work-ownership.js';
import { teamConfigOf } from '../runtime.js';
import type { SessionMemberService } from './session-members.js';

/** 求值时读取最终配置和真实工具表；成员不可继承贡献过程中的中间快照。 */
export function memberExecutorExtension(
  handle: WorkExecutionHandle,
  service: SessionMemberService,
): AgentExtension {
  return ({ run, config, suite }) => {
    const team = teamConfigOf(config);
    if (team === undefined || team.actor.role !== 'leader') {
      return undefined;
    }
    const members = service.pool.of(run.session.sessionId);
    const store = workStoreFor(run, config);
    if (store === undefined) {
      throw new Error('团队成员缺少工作项存储。');
    }
    handle.configure(config);
    handle.addInFlight(() => members.inFlight().map((one) => one.workId));
    const notify = (message: string): void =>
      config.events?.({ type: 'notice', level: 'warn', code: 'TEAM_MEMBER_SETTLEMENT', message });
    const settler = createWorkSettler({
      store,
      emit: config.events,
      onRejected: (rejection) =>
        notify(
          `工作项 ${rejection.workId} 的结果未能写入：${rejection.message}。请重新打开会话查看状态。`,
        ),
    });
    handle.registry.register(MEMBER_ASSIGNEE_KIND, {
      async start(item) {
        if (team.experts === undefined) {
          throw new Error('本轮未提供可用的团队专家来源。');
        }
        const started = await createMemberStarter(run, config, {
          members,
          inheritedTools: suite.tools,
          experts: team.experts,
          extraWritableRoots: config.extraWritableRoots ?? team.extraWritableRoots,
        })(item, { emit: config.events ?? (() => undefined) });
        const completion = started.done
          .then(async (settled) => {
            const guard = await settleGuard({ store, team: team.config, dispatched: item });
            if (guard.kind === 'reassigned') {
              notify(
                `成员「${guard.member}」的工作项 ${item.id} 已改由他人负责，本次结果不会覆盖当前进度。请确认当前负责人与任务状态。`,
              );
              return;
            }
            await settler.settleMember(item.id, settled);
          })
          .catch((error: unknown) =>
            notify(`成员结果写入失败：${String(error)}。请重新打开会话查看状态。`),
          );
        service.track(completion);
      },
      cancel(item, reason) {
        members.cancel(item.id, reason);
      },
    });
    return undefined;
  };
}
