import { createMemberRegistry, type MemberRegistry } from '../member-registry.js';
import type { MemberRegistryPool } from '../runtime.js';
import type { LoadedExpertPackage } from '@topos/core';
import type { CollaborationBroker } from '@topos/plugin-subagent/node';
import { TEAM_PLUGIN_ID } from '../runtime.js';
import { teamCommunicationParticipants } from './communication-participants.js';
import { teamSourceFor } from './control-source.js';

export const TEAM_MEMBERS_SERVICE = '@topos/plugin-team.members';
export interface SessionMemberService {
  readonly broker?: CollaborationBroker;
  readonly pool: MemberRegistryPool;
  track(completion: Promise<unknown>): void;
  configureAssets(
    packages: readonly LoadedExpertPackage[],
    environment: Readonly<Record<string, string | undefined>>,
  ): void;
  dispose(): Promise<void>;
}

/** 名册终态与实际执行结束不是同一时刻；释放必须等待执行 promise 的清理路径。 */
export function createSessionMemberService(broker?: CollaborationBroker): SessionMemberService {
  const registries = new Map<string, MemberRegistry>();
  const pending = new Set<Promise<unknown>>();
  let closed = false;
  let packages: readonly LoadedExpertPackage[] = [];
  let environment: Readonly<Record<string, string | undefined>> = {};
  const off = broker?.registerParticipants(TEAM_PLUGIN_ID, (workspace, parentSessionId) =>
    teamCommunicationParticipants(
      workspace,
      parentSessionId,
      teamSourceFor(workspace, packages),
      environment,
    ),
  );
  const pool: MemberRegistryPool = {
    of(sessionId) {
      if (closed) {
        throw new Error('团队会话已释放，不能再启动成员。');
      }
      const hit = registries.get(sessionId);
      if (hit !== undefined) {
        return hit;
      }
      const made = createMemberRegistry();
      registries.set(sessionId, made);
      return made;
    },
    cancel(sessionId, reason) {
      return registries.get(sessionId)?.cancelAll(reason) ?? [];
    },
    drop(sessionId, reason) {
      registries.get(sessionId)?.cancelAll(reason);
      registries.delete(sessionId);
    },
  };
  return {
    ...(broker === undefined ? {} : { broker }),
    pool,
    configureAssets(nextPackages, nextEnvironment) {
      packages = nextPackages;
      environment = nextEnvironment;
    },
    track(completion) {
      pending.add(completion);
      void completion.then(
        () => pending.delete(completion),
        () => pending.delete(completion),
      );
    },
    async dispose() {
      closed = true;
      for (const registry of registries.values()) {
        registry.cancelAll('会话已结束。');
      }
      await Promise.allSettled([...pending]);
      registries.clear();
      off?.();
    },
  };
}
