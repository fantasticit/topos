import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  type ProcessContext,
  type RunContext,
  type ScopeLevel,
  type SessionContext,
  type WorkspaceContext,
  assertActive,
  beginRun,
  createProcessContext,
  isCompositionError,
  openSessionContext,
  openWorkspaceContext,
} from '@/composition';

import { dropHome, makeHome } from './support';

/**
 * 分层是本模块唯一真正难的部分：**层级错配是长程任务泄漏的主要来源**。
 *
 * 两种错配各自对应一条机检：
 *  - 上层持有下层实例 → 结构扫描：任何上下文对象的字段里不得出现层级更低的上下文；
 *  - 下层缓存上层的可变状态 → 上下文一律冻结，且失效判定沿引用**向上**问，
 *    不靠上层往下推送。
 *
 * 只有向上引用还带来一个白拿的好处：上层 dispose 之后，下层无需被通知就已失效——
 * 因为它每次都要向上问一遍。要做到"上层通知下层"，上层就得持有下层，
 * 那正是第一条要禁的东西。
 */
const LEVEL_ORDER: Readonly<Record<ScopeLevel, number>> = {
  process: 0,
  workspace: 1,
  session: 2,
  run: 3,
};

function levelOf(value: unknown): ScopeLevel | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const level = (value as { level?: unknown }).level;
  return typeof level === 'string' && level in LEVEL_ORDER ? (level as ScopeLevel) : undefined;
}

/** 一个上下文对象直接引用到的其它上下文层级（含容器里的）。 */
function referencedLevels(context: object): ScopeLevel[] {
  const found: ScopeLevel[] = [];
  for (const value of Object.values(context)) {
    const candidates = Array.isArray(value) ? value : [value];
    for (const candidate of candidates) {
      const level = levelOf(candidate);
      if (level !== undefined) {
        found.push(level);
      }
    }
  }
  return found;
}

let home = '';
let runtime: ProcessContext;
let workspace: WorkspaceContext;
let session: SessionContext;
let run: RunContext;

beforeEach(async () => {
  home = await makeHome('composition-layering');
  runtime = createProcessContext({ home });
  workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  session = openSessionContext(workspace, { sessionId: 's1' });
  run = beginRun(session, { runId: 'r1' });
});

afterEach(async () => {
  runtime.dispose();
  await dropHome(home);
});

describe('组合根/分层：只向上引用', () => {
  it('每层只引用比自己高的层，任何上下文都不持有下层实例', () => {
    const offenders = [runtime, workspace, session, run]
      .map((context) => ({
        level: context.level,
        referenced: referencedLevels(context).filter(
          (referenced) => LEVEL_ORDER[referenced] >= LEVEL_ORDER[context.level],
        ),
      }))
      .filter((entry) => entry.referenced.length > 0);

    expect(offenders).toEqual([]);
  });

  it('引用链确实存在：下层能一路问到上层，不是靠各自复制一份配置', () => {
    expect(run.session).toBe(session);
    expect(session.workspace).toBe(workspace);
    expect(workspace.process).toBe(runtime);
  });

  it('四层上下文全部冻结：拿到引用的人改不了它的层级归属与接缝实例', () => {
    expect([runtime, workspace, session, run].every((context) => Object.isFrozen(context))).toBe(
      true,
    );
  });

  it('反复开关运行不在会话上留下任何痕迹——长会话不会越跑越胖', () => {
    const before = Object.entries(session);

    for (let index = 0; index < 50; index += 1) {
      beginRun(session, { runId: `r-${index}` }).dispose();
    }

    expect(Object.entries(session)).toStrictEqual(before);
  });
});

describe('组合根/分层：失效沿链向下传播', () => {
  it('dispose 进程即让工作区、会话、运行一并失效，无需逐个通知', () => {
    runtime.dispose();

    expect([workspace.disposed, session.disposed, run.disposed]).toEqual([true, true, true]);
  });

  it('dispose 工作区不影响进程，只影响它自己与更下层', () => {
    workspace.dispose();

    expect(runtime.disposed).toBe(false);
    expect([workspace.disposed, session.disposed, run.disposed]).toEqual([true, true, true]);
  });

  it('同层之间互不牵连：一个会话失效不影响另一个', () => {
    const other = openSessionContext(workspace, { sessionId: 's2' });

    session.dispose();

    expect(other.disposed).toBe(false);
  });

  it('已失效的上下文再被使用即报错，而不是悄悄工作在半拆状态', () => {
    session.dispose();

    expect(() => assertActive(session, '追加会话事实')).toThrow(/追加会话事实/);
  });

  it('未失效时 assertActive 放行，不做任何多余动作', () => {
    expect(() => assertActive(run, '执行一步')).not.toThrow();
  });

  it('失效错误可按错误码分流，调用方不必去匹配文案', () => {
    session.dispose();
    let caught: unknown = null;
    try {
      assertActive(session, '追加会话事实');
    } catch (error) {
      caught = error;
    }

    expect(isCompositionError(caught, 'CONTEXT_DISPOSED')).toBe(true);
    expect(isCompositionError(caught, 'WORKSPACE_NOT_FOUND')).toBe(false);
    expect(isCompositionError(new Error('别的错'))).toBe(false);
  });
});
