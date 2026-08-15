/**
 * tasks 2.1–2.5：把流程模板实例化成一棵工作项子树。
 *
 * 本文件只测**纯逻辑**：吃一份已解析好的 `WorkflowTemplate`，吐一批 `WorkOperation`。
 * 不碰解析器（`parse.ts` 由另一条线实现），不碰存储——被测模块根本不认识它们，
 * 这正是它要保持的性质：可测、可预演（把操作先给人看再落盘）。
 *
 * 两条断言纪律：
 *
 *  1. **四种标记逐个断言**，不数个数。数个数的用例在"把 required 错写成 needsApproval"
 *     这种变异下依然全绿，等于没测。
 *  2. **产出的操作序列必须能被 `work/tree.ts` 的真不变量接受**。这里不写替身：
 *     替身能接受的东西，真树未必接受，而真正会崩的是线上那棵真树。
 */
import { describe, expect, it } from 'vitest';

import { applyWorkOperations } from '@/work/tree';
import type { WorkItem, WorkOperation } from '@/work/types';
import { instantiateWorkflow } from '@/workflow/instantiate';
import type { WorkflowStep, WorkflowTemplate } from '@/workflow/types';
import { WorkflowError } from '@/workflow/types';

// ── 夹具 ──────────────────────────────────────────────────────────────────

function step(title: string, depth: number, over: Partial<WorkflowStep> = {}): WorkflowStep {
  return { title, depth, ...over };
}

function template(steps: readonly WorkflowStep[], name = '发布流程'): WorkflowTemplate {
  return {
    meta: { name, description: '把改动发到线上', whenToUse: '准备发版时' },
    steps,
  };
}

/** 自增标识生成器。**本模块不许依赖 `node:crypto`**，标识一律由调用方注入。 */
function counter(prefix: string): () => string {
  let seen = 0;
  return () => {
    seen += 1;
    return `${prefix}-${seen}`;
  };
}

function created(operations: readonly WorkOperation[]): readonly WorkItem[] {
  return operations.map((operation) => {
    if (operation.kind !== 'create') {
      throw new Error(`期望只有 create 操作，实际出现 ${operation.kind}`);
    }
    return operation.item;
  });
}

function byTitle(items: readonly WorkItem[], title: string): WorkItem {
  const found = items.find((entry) => entry.title === title);
  if (found === undefined) {
    throw new Error(`集合里没有标题为 ${title} 的工作项`);
  }
  return found;
}

/** 走一遍真不变量。整批被拒时把拒绝码抛出来，免得断言只看到一句"false"。 */
function applyAll(operations: readonly WorkOperation[], base: readonly WorkItem[] = []) {
  const result = applyWorkOperations(base, operations);
  if (!result.ok) {
    throw new Error(`真树拒绝了实例化结果：${result.code} / ${result.message}`);
  }
  return result.items;
}

const LINEAR = template([
  step('准备', 0),
  step('跑测试', 1),
  step('打包', 1),
  step('发布', 0),
  step('灰度', 1),
]);

// ── 2.1 层级与顺序 ────────────────────────────────────────────────────────

describe('实例化：模板层级变成父子链', () => {
  it('depth 落成 parentId 链', () => {
    const out = instantiateWorkflow({ template: LINEAR, newId: counter('w') });
    const items = created(out.operations);

    const prepare = byTitle(items, '准备');
    const test = byTitle(items, '跑测试');
    const pack = byTitle(items, '打包');
    const release = byTitle(items, '发布');
    const canary = byTitle(items, '灰度');

    expect(prepare.parentId).toBe(out.rootId);
    expect(release.parentId).toBe(out.rootId);
    expect(test.parentId).toBe(prepare.id);
    expect(pack.parentId).toBe(prepare.id);
    expect(canary.parentId).toBe(release.id);
  });

  it('同层顺序 = 模板里的顺序（「必经阻塞后继」全靠它，任何一层都不许重排）', () => {
    const out = instantiateWorkflow({ template: LINEAR, newId: counter('w') });
    const items = created(out.operations);
    const orderOf = (parentId: string | undefined): readonly string[] =>
      items.filter((entry) => entry.parentId === parentId).map((entry) => entry.title);

    expect(orderOf(out.rootId)).toEqual(['准备', '发布']);
    expect(orderOf(byTitle(items, '准备').id)).toEqual(['跑测试', '打包']);
  });

  it('stepIds 与模板步骤逐位对应', () => {
    const out = instantiateWorkflow({ template: LINEAR, newId: counter('w') });
    const items = created(out.operations);
    const titles = out.stepIds.map((id) => {
      const found = items.find((entry) => entry.id === id);
      if (found === undefined) {
        throw new Error(`stepIds 里的 ${id} 不在产出的工作项里`);
      }
      return found.title;
    });

    expect(titles).toEqual(LINEAR.steps.map((entry) => entry.title));
  });

  it('父项先于子项落盘（否则真树会报 parent-missing）', () => {
    const out = instantiateWorkflow({ template: LINEAR, newId: counter('w') });
    const items = created(out.operations);
    const seen = new Set<string>();

    for (const entry of items) {
      if (entry.parentId !== undefined) {
        expect(seen.has(entry.parentId)).toBe(true);
      }
      seen.add(entry.id);
    }
  });

  it('层级跳跃（0 → 2）被判为 workflow-invalid，而不是硬造一个中间父项', () => {
    const jumpy = template([step('准备', 0), step('深处', 2)]);

    expect(() => instantiateWorkflow({ template: jumpy, newId: counter('w') })).toThrow(
      WorkflowError,
    );
    try {
      instantiateWorkflow({ template: jumpy, newId: counter('w') });
      expect.unreachable('层级跳跃必须抛错');
    } catch (error) {
      expect((error as WorkflowError).code).toBe('workflow-invalid');
    }
  });

  it('首步不在 depth 0 同样被判为 workflow-invalid', () => {
    const floating = template([step('悬空', 1)]);

    try {
      instantiateWorkflow({ template: floating, newId: counter('w') });
      expect.unreachable('首步不在根层必须抛错');
    } catch (error) {
      expect((error as WorkflowError).code).toBe('workflow-invalid');
    }
  });

  it('没有任何步骤的模板被判为 workflow-invalid', () => {
    try {
      instantiateWorkflow({ template: template([]), newId: counter('w') });
      expect.unreachable('空模板必须抛错');
    } catch (error) {
      expect((error as WorkflowError).code).toBe('workflow-invalid');
    }
  });
});

// ── 2.2 四种标记逐个落成字段 ──────────────────────────────────────────────

describe('实例化：四种标记逐个落成约束字段', () => {
  const MARKED = template([
    step('评审', 0, { required: true }),
    step('上线', 0, { needsApproval: true }),
    step('并行组', 0, { parallelChildren: true }),
    step('查文档', 1),
    step('查代码', 1),
    step('审计', 0, { expert: 'security' }),
    step('审计子步', 1),
  ]);

  it('[必经] 落成 required，且只落在它自己那一步', () => {
    const items = created(
      instantiateWorkflow({ template: MARKED, newId: counter('w') }).operations,
    );

    expect(byTitle(items, '评审').required).toBe(true);
    expect(byTitle(items, '上线').required).toBeUndefined();
    expect(byTitle(items, '并行组').required).toBeUndefined();
  });

  it('[需审批] 落成 needsApproval，且只落在它自己那一步', () => {
    const items = created(
      instantiateWorkflow({ template: MARKED, newId: counter('w') }).operations,
    );

    expect(byTitle(items, '上线').needsApproval).toBe(true);
    expect(byTitle(items, '评审').needsApproval).toBeUndefined();
  });

  it('[并行] 落在父项的 parallelChildren 上（层 = 同一父项下的兄弟）', () => {
    const items = created(
      instantiateWorkflow({ template: MARKED, newId: counter('w') }).operations,
    );

    expect(byTitle(items, '并行组').parallelChildren).toBe(true);
    expect(byTitle(items, '查文档').parallelChildren).toBeUndefined();
    expect(byTitle(items, '查代码').parallelChildren).toBeUndefined();
    expect(byTitle(items, '评审').parallelChildren).toBeUndefined();
  });

  it('[专家:x] 落成 assignee 为该专家的子代理', () => {
    const items = created(
      instantiateWorkflow({ template: MARKED, newId: counter('w') }).operations,
    );

    expect(byTitle(items, '审计').assignee).toEqual({
      kind: 'subagent',
      expert: 'security',
      mode: 'one-shot',
    });
  });

  it('子代理模式可由调用方指定', () => {
    const items = created(
      instantiateWorkflow({
        template: MARKED,
        newId: counter('w'),
        subagentMode: 'continuable',
      }).operations,
    );

    expect(byTitle(items, '审计').assignee).toEqual({
      kind: 'subagent',
      expert: 'security',
      mode: 'continuable',
    });
  });

  it('标记不向下继承：[专家:x] 的子步骤仍是 self', () => {
    const items = created(
      instantiateWorkflow({ template: MARKED, newId: counter('w') }).operations,
    );

    expect(byTitle(items, '审计子步').assignee).toEqual({ kind: 'self' });
  });

  it('没有标记的步骤一个约束字段都不带', () => {
    const items = created(
      instantiateWorkflow({ template: MARKED, newId: counter('w') }).operations,
    );
    const plain = byTitle(items, '查文档');

    expect(plain.required).toBeUndefined();
    expect(plain.needsApproval).toBeUndefined();
    expect(plain.parallelChildren).toBeUndefined();
    expect(plain.assignee).toEqual({ kind: 'self' });
  });

  it('专家名为空串按 workflow-invalid 拒掉，不落一个指向空专家的子代理', () => {
    const broken = template([step('审计', 0, { expert: '  ' })]);

    try {
      instantiateWorkflow({ template: broken, newId: counter('w') });
      expect.unreachable('空专家名必须抛错');
    } catch (error) {
      expect((error as WorkflowError).code).toBe('workflow-invalid');
    }
  });

  it('步骤标题为空按 workflow-invalid 拒掉', () => {
    const broken = template([step('   ', 0)]);

    try {
      instantiateWorkflow({ template: broken, newId: counter('w') });
      expect.unreachable('空标题必须抛错');
    } catch (error) {
      expect((error as WorkflowError).code).toBe('workflow-invalid');
    }
  });
});

// ── 2.3 origin ────────────────────────────────────────────────────────────

describe('实例化：origin 记得住是谁生成的', () => {
  it('每一项的 origin 都是 {kind:"workflow", ref: 模板名}', () => {
    const out = instantiateWorkflow({ template: LINEAR, newId: counter('w') });
    const items = created(out.operations);

    expect(items.length).toBeGreaterThan(LINEAR.steps.length);
    for (const entry of items) {
      expect(entry.origin).toEqual({ kind: 'workflow', ref: '发布流程' });
    }
  });

  it('换一份模板，ref 跟着换', () => {
    const items = created(
      instantiateWorkflow({ template: template([step('唯一步', 0)], '巡检'), newId: counter('w') })
        .operations,
    );

    expect(items.map((entry) => entry.origin)).toEqual([
      { kind: 'workflow', ref: '巡检' },
      { kind: 'workflow', ref: '巡检' },
    ]);
  });
});

// ── 2.4 两次实例化互不干扰 ────────────────────────────────────────────────

describe('实例化：同一份模板两次互不干扰', () => {
  const MARKED = template([
    step('必经步', 0, { required: true }),
    step('并行组', 0, { parallelChildren: true }),
    step('子步', 1),
  ]);

  it('标识不撞，且两棵子树能在同一棵树里共存', () => {
    const first = instantiateWorkflow({ template: MARKED, newId: counter('a') });
    const second = instantiateWorkflow({ template: MARKED, newId: counter('b') });

    const firstIds = created(first.operations).map((entry) => entry.id);
    const secondIds = created(second.operations).map((entry) => entry.id);
    expect(firstIds.filter((id) => secondIds.includes(id))).toEqual([]);

    const items = applyAll([...first.operations, ...second.operations]);
    expect(items.length).toBe(firstIds.length + secondIds.length);
    expect(items.filter((entry) => entry.id === first.rootId).length).toBe(1);
    expect(items.filter((entry) => entry.id === second.rootId).length).toBe(1);
  });

  it('两棵子树各自完整：每棵都有自己的必经步与并行父项，互不借用', () => {
    const first = instantiateWorkflow({ template: MARKED, newId: counter('a') });
    const second = instantiateWorkflow({ template: MARKED, newId: counter('b') });
    const items = applyAll([...first.operations, ...second.operations]);

    const subtree = (rootId: string): readonly WorkItem[] => {
      const ids = new Set<string>([rootId]);
      for (const entry of items) {
        if (entry.parentId !== undefined && ids.has(entry.parentId)) {
          ids.add(entry.id);
        }
      }
      return items.filter((entry) => ids.has(entry.id));
    };

    for (const rootId of [first.rootId, second.rootId]) {
      const own = subtree(rootId);
      expect(own.length).toBe(4);
      expect(own.filter((entry) => entry.required === true).map((entry) => entry.title)).toEqual([
        '必经步',
      ]);
      expect(
        own.filter((entry) => entry.parallelChildren === true).map((entry) => entry.title),
      ).toEqual(['并行组']);
    }
  });

  it('约束不串：先实例化带标记的模板，再实例化不带标记的，后者一个约束都不带', () => {
    instantiateWorkflow({ template: MARKED, newId: counter('a') });
    const plain = created(
      instantiateWorkflow({
        template: template([step('干活', 0), step('子活', 1)], '素模板'),
        newId: counter('b'),
      }).operations,
    );

    for (const entry of plain) {
      expect(entry.required).toBeUndefined();
      expect(entry.needsApproval).toBeUndefined();
      expect(entry.parallelChildren).toBeUndefined();
      expect(entry.assignee).toEqual({ kind: 'self' });
    }
  });

  it('生成器给不出唯一标识时当场报错，不放一棵坏树出去', () => {
    expect(() => instantiateWorkflow({ template: MARKED, newId: () => 'same' })).toThrow(/标识/u);
  });
});

// ── 2.5 纯函数：产出的是操作，不是落盘 ────────────────────────────────────

describe('实例化：产出的是一批 WorkOperation', () => {
  it('全部是 create，且数量 = 步骤数 + 1（模板根）', () => {
    const out = instantiateWorkflow({ template: LINEAR, newId: counter('w') });

    expect(out.operations.map((operation) => operation.kind)).toEqual(
      new Array<string>(LINEAR.steps.length + 1).fill('create'),
    );
  });

  it('同样的入参得到同样的产出（纯函数，可预演）', () => {
    const first = instantiateWorkflow({ template: LINEAR, newId: counter('w') });
    const second = instantiateWorkflow({ template: LINEAR, newId: counter('w') });

    expect(second.operations).toEqual(first.operations);
    expect(second.rootId).toBe(first.rootId);
  });
});

// ── 2.6 结果必须过真不变量 ────────────────────────────────────────────────

describe('实例化：结果被 work/tree.ts 的真不变量接受', () => {
  it('整批操作被真树接受，且全部落成 pending（同层多个 in_progress 会被拒）', () => {
    const out = instantiateWorkflow({ template: LINEAR, newId: counter('w') });
    const items = applyAll(out.operations);

    expect(items.map((entry) => entry.status)).toEqual(
      new Array<string>(LINEAR.steps.length + 1).fill('pending'),
    );
  });

  it('挂到已存在的父项下：真树接受，根项挂在指定父项上', () => {
    const host: WorkItem = {
      id: 'host',
      title: '当前焦点',
      status: 'in_progress',
      scope: 'workspace',
      assignee: { kind: 'self' },
      origin: { kind: 'model' },
    };
    const out = instantiateWorkflow({
      template: LINEAR,
      newId: counter('w'),
      parentId: 'host',
    });
    const items = applyAll(out.operations, [host]);
    const root = items.find((entry) => entry.id === out.rootId);

    expect(root?.parentId).toBe('host');
    expect(items.length).toBe(LINEAR.steps.length + 2);
  });

  it('默认作用域是 session；工作区级要调用方显式要', () => {
    const bySession = created(
      instantiateWorkflow({ template: LINEAR, newId: counter('w') }).operations,
    );
    const byWorkspace = created(
      instantiateWorkflow({ template: LINEAR, newId: counter('w'), scope: 'workspace' }).operations,
    );

    expect(bySession.every((entry) => entry.scope === 'session')).toBe(true);
    expect(byWorkspace.every((entry) => entry.scope === 'workspace')).toBe(true);
  });

  it('工作区级子树挂在会话级父项下会被真树按 scope-mismatch 拒掉（不由本模块编造放行）', () => {
    const host: WorkItem = {
      id: 'host',
      title: '会话级焦点',
      status: 'pending',
      scope: 'session',
      assignee: { kind: 'self' },
      origin: { kind: 'model' },
    };
    const out = instantiateWorkflow({
      template: LINEAR,
      newId: counter('w'),
      parentId: 'host',
      scope: 'workspace',
    });
    const result = applyWorkOperations([host], out.operations);

    expect(result.ok).toBe(false);
    expect(result.ok ? undefined : result.code).toBe('scope-mismatch');
  });

  it('并行标记落到真树上是有效的：被标记父项下允许两个子项同时进行中', () => {
    const parallel = template([
      step('并行组', 0, { parallelChildren: true }),
      step('甲', 1),
      step('乙', 1),
    ]);
    const out = instantiateWorkflow({ template: parallel, newId: counter('w') });
    const items = applyAll(out.operations);
    const [a, b] = items.filter((entry) => entry.title === '甲' || entry.title === '乙');

    const started = applyWorkOperations(items, [
      { kind: 'update', id: a?.id ?? '', status: 'in_progress' },
      { kind: 'update', id: b?.id ?? '', status: 'in_progress' },
    ]);

    expect(started.ok).toBe(true);
  });

  it('未标记并行的层仍是串行：真树按 layer-busy 拒第二个', () => {
    const out = instantiateWorkflow({ template: LINEAR, newId: counter('w') });
    const items = applyAll(out.operations);
    const prepare = byTitle(items, '准备');
    const release = byTitle(items, '发布');

    const started = applyWorkOperations(items, [
      { kind: 'update', id: prepare.id, status: 'in_progress' },
      { kind: 'update', id: release.id, status: 'in_progress' },
    ]);

    expect(started.ok ? 'ok' : started.code).toBe('layer-busy');
  });
});
