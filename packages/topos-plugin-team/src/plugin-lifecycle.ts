import type { RunContext } from '@topos/core';
import type {
  PluginDataScopeHandle,
  PluginLifecycleContribution,
  PluginScopeContext,
} from '@topos/plugin-node-api';

import { createMemberRegistry, type MemberRegistry } from './member-registry.js';

interface RunContextPort {
  current(): RunContext;
}

export interface TeamPluginLifecycle {
  readonly contribution: PluginLifecycleContribution;
  membersFor(run: RunContext): MemberRegistry | undefined;
}

/** 一次 plugin generation 内的 Team 作用域状态；Host 只交通用 run.context 端口。 */
export function createTeamPluginLifecycle(): TeamPluginLifecycle {
  const sessions = new WeakMap<PluginDataScopeHandle, MemberRegistry>();
  const runs = new WeakMap<RunContext, MemberRegistry>();
  const contribution: PluginLifecycleContribution = Object.freeze({
    openSession(context: PluginScopeContext<'session'>) {
      const members = createMemberRegistry();
      sessions.set(context.scope, members);
      return {
        close() {
          members.cancelAll('团队会话已经关闭。');
          sessions.delete(context.scope);
        },
      };
    },
    openRun(context: PluginScopeContext<'run'>) {
      const members = context.parent === undefined ? undefined : sessions.get(context.parent);
      const run = context.platform.capability<RunContextPort>('run.context')?.current();
      if (members === undefined || run === undefined) {
        throw new Error('团队运行缺少已激活的会话名册或 run.context 平台端口。');
      }
      members.reopen();
      runs.set(run, members);
      const abort = () => {
        members.cancelAll('所属运行已经中止。');
      };
      run.signal.addEventListener('abort', abort, { once: true });
      return {
        close() {
          run.signal.removeEventListener('abort', abort);
          runs.delete(run);
        },
      };
    },
  });
  return Object.freeze({
    contribution,
    membersFor(run: RunContext): MemberRegistry | undefined {
      return runs.get(run);
    },
  });
}
