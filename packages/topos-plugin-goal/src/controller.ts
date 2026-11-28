import { randomUUID } from 'node:crypto';
import type { PluginAgentAccess, PlatformInputOutcome } from '@topos/plugin-node-api';
import type { GoalState, GoalStore, GoalVerdict, SetGoalInput } from './types.js';
function limit(value: number | null) {
  return value === null || (Number.isSafeInteger(value) && value > 0);
}
function validate(input: SetGoalInput) {
  if (
    typeof input.objective !== 'string' ||
    !input.objective.trim() ||
    input.objective.length > 8000 ||
    !limit(input.maxTurns) ||
    !limit(input.maxTokens) ||
    (input.sandboxMode !== undefined &&
      !['read-only', 'workspace-write'].includes(input.sandboxMode))
  ) {
    throw new Error('目标或执行限制无效，请核对后重试。');
  }
}
function tokenTotal(outcome: PlatformInputOutcome): number | null {
  const u = outcome.usage;
  if (u === undefined) {
    return null;
  }
  const values = [u.inputTokens, u.outputTokens, u.cacheReadTokens, u.cacheWriteTokens];
  return values.every((n) => Number.isSafeInteger(n) && n >= 0)
    ? values.reduce((a, b) => a + b, 0)
    : null;
}
export class GoalController {
  private tail: Promise<unknown> = Promise.resolve();
  private fence = 0;
  constructor(
    private store: GoalStore,
    private agent: PluginAgentAccess,
    private ref: GoalState['ref'],
  ) {}
  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail
      .catch(() => undefined)
      .then(() =>
        this.store.runExclusive === undefined ? operation() : this.store.runExclusive(operation),
      );
    this.tail = result;
    return result;
  }
  private async save(state: GoalState) {
    state.revision++;
    await this.store.write(state);
    return state;
  }
  private async requireState() {
    const state = await this.store.read();
    if (state === null) {
      throw new Error('尚未设置目标，请先填写目标。');
    }
    return state;
  }
  read() {
    return this.store.read();
  }
  private async settle(state: GoalState): Promise<boolean> {
    if (state.lastInputId === undefined || state.countedInputId === state.lastInputId) {
      return true;
    }
    const outcome = await this.agent.readInputOutcome(
      this.ref.workspaceId,
      this.ref.sessionId,
      state.lastInputId,
    );
    if (!outcome.settled) {
      if (!outcome.seen && this.agent.session(this.ref.sessionId)?.phase === 'idle') {
        state.status = 'paused';
        state.reason = 'receipt-unknown';
        await this.save(state);
      }
      return false;
    }
    state.countedInputId = state.lastInputId;
    state.turns++;
    const tokens = tokenTotal(outcome);
    state.tokens = state.tokens === null || tokens === null ? null : state.tokens + tokens;
    if (state.status === 'active') {
      if (outcome.status !== 'ok') {
        state.status = 'paused';
        state.reason = 'run-interrupted';
      } else if (state.verdict === 'complete') {
        state.status = 'completed';
      } else if (state.verdict === 'blocked') {
        state.status = 'blocked';
      } else if (state.verdict !== 'continue') {
        state.status = 'paused';
        state.reason = 'verdict-missing';
      }
    }
    if (state.status === 'active' && this.exhausted(state)) {
      state.status = 'limit-reached';
      state.reason = state.tokens === null ? 'usage-unknown' : 'limit';
    }
    await this.save(state);
    return true;
  }
  private exhausted(state: GoalState) {
    return (
      (state.maxTurns !== null && state.turns >= state.maxTurns) ||
      (state.maxTokens !== null && (state.tokens === null || state.tokens >= state.maxTokens))
    );
  }
  private async advance(token: number) {
    const state = await this.store.read();
    if (state === null || state.status !== 'active' || token !== this.fence) {
      return state;
    }
    if (!(await this.settle(state)) || state.status !== 'active' || token !== this.fence) {
      return state;
    }
    const session = this.agent.session(this.ref.sessionId);
    if (
      session === undefined ||
      session.workspaceId !== this.ref.workspaceId ||
      session.hasPendingInput === undefined
    ) {
      state.status = 'blocked';
      state.reason = 'runtime-unavailable';
      return this.save(state);
    }
    if (
      session.phase !== 'idle' ||
      session.hasPendingInput ||
      this.agent.listPending(this.ref.sessionId).length > 0
    ) {
      return state;
    }
    if (token !== this.fence) {
      return state;
    }
    state.lastInputId = `goal-${randomUUID()}`;
    delete state.verdict;
    await this.save(state);
    if (token !== this.fence) {
      state.status = 'paused';
      state.reason = 'user-paused';
      return this.save(state);
    }
    try {
      await this.agent.submit({
        sessionId: this.ref.sessionId,
        inputId: state.lastInputId,
        text: [
          `持续目标：${state.objective}`,
          `本轮标识：${state.lastInputId}；目标代次：${state.generation}。`,
          '本轮结束前调用 goal_status，用 continue、complete 或 blocked 明确报告目标状态。普通补充不改变此目标。',
        ].join('\n'),
        sandboxMode: state.sandboxMode,
        ...(state.modelProfileId === undefined ? {} : { modelProfileId: state.modelProfileId }),
      });
    } catch {
      state.status = 'paused';
      state.reason = 'submission-unknown';
      await this.save(state);
    }
    return state;
  }
  set(input: SetGoalInput) {
    validate(input);
    const token = ++this.fence;
    return this.serial(async () => {
      const current = await this.store.read();
      if ((current?.revision ?? 0) !== input.expectedRevision) {
        throw new Error('目标已变化，请重新读取后保存。');
      }
      if (current?.lastInputId !== undefined && current.status === 'active') {
        throw new Error('目标仍在运行，请先暂停后修改。');
      }
      const state: GoalState = {
        schemaVersion: 1,
        ref: this.ref,
        revision: current?.revision ?? 0,
        generation: (current?.generation ?? 0) + 1,
        objective: input.objective.trim(),
        status: 'active',
        maxTurns: input.maxTurns,
        maxTokens: input.maxTokens,
        turns: 0,
        tokens: 0,
        sandboxMode: input.sandboxMode ?? 'read-only',
        ...(input.modelProfileId === undefined ? {} : { modelProfileId: input.modelProfileId }),
      };
      await this.save(state);
      return this.advance(token);
    });
  }
  tick() {
    const token = this.fence;
    return this.serial(() => this.advance(token));
  }
  verdict(inputId: string, verdict: GoalVerdict, generation: number) {
    return this.serial(async () => {
      const state = await this.requireState();
      if (
        state.status !== 'active' ||
        state.generation !== generation ||
        state.lastInputId !== inputId ||
        !['continue', 'complete', 'blocked'].includes(verdict)
      ) {
        throw new Error('目标状态报告已失效，请核对当前目标。');
      }
      state.verdict = verdict;
      return this.save(state);
    });
  }
  pause() {
    return this.stop('paused', 'user-paused');
  }
  complete() {
    return this.stop('completed', 'user-completed');
  }
  clear() {
    return this.stop('cleared', 'user-cleared');
  }
  private stop(status: 'paused' | 'cleared' | 'completed', reason: string) {
    ++this.fence;
    return this.serial(async () => {
      const state = await this.requireState();
      if (state.status === status) {
        return state;
      }
      state.status = status;
      state.generation++;
      state.reason = reason;
      await this.save(state);
      if (
        state.lastInputId !== undefined &&
        this.agent.session(this.ref.sessionId)?.activeInputId === state.lastInputId
      ) {
        this.agent.cancel(this.ref.sessionId);
      }
      return state;
    });
  }
  resume(expectedRevision: number) {
    const token = ++this.fence;
    return this.serial(async () => {
      const state = await this.requireState();
      if (
        state.revision !== expectedRevision ||
        !['paused', 'blocked', 'limit-reached'].includes(state.status)
      ) {
        throw new Error('目标状态已变化，请核对后重试。');
      }
      if (
        !(await this.settle(state)) ||
        state.reason === 'receipt-unknown' ||
        state.reason === 'submission-unknown'
      ) {
        throw new Error('上次提交结果未知，请先在任务中核对。');
      }
      if (this.exhausted(state)) {
        throw new Error('目标已达到限制，请先修改执行限制。');
      }
      state.status = 'active';
      state.generation++;
      delete state.reason;
      await this.save(state);
      return this.advance(token);
    });
  }
  recover() {
    ++this.fence;
    return this.serial(async () => {
      const state = await this.store.read();
      if (state !== null && state.status === 'active') {
        state.status = 'paused';
        state.generation++;
        state.reason = 'restart-review';
        await this.save(state);
      }
      return state;
    });
  }
  close() {
    ++this.fence;
    return this.serial(async () => {
      const state = await this.store.read();
      if (state?.status === 'active') {
        state.status = 'paused';
        state.generation++;
        state.reason = 'runtime-closed';
        await this.save(state);
        if (
          state.lastInputId !== undefined &&
          this.agent.session(this.ref.sessionId)?.activeInputId === state.lastInputId
        ) {
          this.agent.cancel(this.ref.sessionId);
        }
      }
    });
  }
}
export function createGoalController(
  store: GoalStore,
  agent: PluginAgentAccess,
  ref: GoalState['ref'],
) {
  return new GoalController(store, agent, ref);
}
