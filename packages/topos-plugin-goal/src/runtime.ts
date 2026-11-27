import { createHash } from 'node:crypto';
import { userDataDocKey, type ProcessContext } from '@topos/core';
import type { PluginAgentAccess } from '@topos/plugin-node-api';
import { createGoalController, type GoalController } from './controller.js';
import type { GoalState, GoalStore } from './types.js';
const NAME = 'goal';
const KEY = Symbol.for('@topos/plugin-goal/controllers/v1');
type Entry = { controller: GoalController; agent: PluginAgentAccess; ref: GoalState['ref'] };
type Registry = WeakMap<ProcessContext, Map<string, Entry>>;
function registry(): Registry {
  const global = globalThis as typeof globalThis & { [KEY]?: Registry };
  return (global[KEY] ??= new WeakMap());
}
function entries(runtime: ProcessContext) {
  const found = registry().get(runtime) ?? new Map<string, Entry>();
  registry().set(runtime, found);
  return found;
}
export function goalKey(userId: string, ref: GoalState['ref']) {
  return userDataDocKey(
    userId,
    NAME,
    `${createHash('sha256').update(JSON.stringify(ref)).digest('hex')}.json`,
  );
}
export function goalStore(
  runtime: ProcessContext,
  userId: string,
  ref: GoalState['ref'],
): GoalStore {
  const key = goalKey(userId, ref);
  return {
    runExclusive(operation) {
      if (runtime.docs.runExclusive === undefined) {
        throw new Error('当前存储不能安全保存目标，请使用本机存储后重试。');
      }
      return runtime.docs.runExclusive(key, operation);
    },
    async read() {
      const raw = await runtime.docs.read(key);
      if (raw === null) {
        return null;
      }
      const value = JSON.parse(raw) as GoalState;
      if (
        value.schemaVersion !== 1 ||
        JSON.stringify(value.ref) !== JSON.stringify(ref) ||
        !Number.isSafeInteger(value.revision)
      ) {
        throw new Error('目标记录无法读取，请保留原记录并重新核对。');
      }
      return value;
    },
    write: (state) => runtime.docs.write(key, JSON.stringify(state)),
  };
}
export function goalEntry(
  runtime: ProcessContext,
  userId: string,
  ref: GoalState['ref'],
  agent?: PluginAgentAccess,
) {
  const map = entries(runtime);
  const key = goalKey(userId, ref);
  const found = map.get(key);
  if (found !== undefined) {
    return found;
  }
  if (agent === undefined) {
    return undefined;
  }
  const entry = {
    controller: createGoalController(goalStore(runtime, userId, ref), agent, ref),
    agent,
    ref,
  };
  map.set(key, entry);
  return entry;
}
export async function recoverGoals(
  runtime: ProcessContext,
  userId: string,
  agent: PluginAgentAccess,
) {
  const keys = await runtime.docs.list(userDataDocKey(userId, NAME));
  if (keys.length > 1000) {
    throw new Error('目标记录过多，请先清理已结束目标后重新启用。');
  }
  for (const key of keys) {
    const raw = await runtime.docs.read(key);
    if (raw === null) {
      continue;
    }
    const state = JSON.parse(raw) as GoalState;
    const entry = goalEntry(runtime, userId, state.ref, agent);
    await entry?.controller.recover();
  }
}
export async function tickGoals(runtime: ProcessContext, userId: string, sessionId?: string) {
  for (const [key, entry] of entries(runtime)) {
    if (
      key.startsWith(userDataDocKey(userId, NAME)) &&
      (sessionId === undefined || entry.ref.sessionId === sessionId)
    ) {
      await entry.controller.tick();
    }
  }
}
export async function closeGoals(runtime: ProcessContext, userId: string) {
  for (const [key, entry] of entries(runtime)) {
    if (key.startsWith(userDataDocKey(userId, NAME))) {
      await entry.controller.close();
      entries(runtime).delete(key);
    }
  }
}
