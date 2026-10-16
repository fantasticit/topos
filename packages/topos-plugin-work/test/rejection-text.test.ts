/**
 * **拒绝正文只许指向真有的出路。**
 *
 * 审查（`topos-prompt-hygiene-and-web-access/review-findings.md` §2）点出的两类毛病：
 *
 *  1. 指向不存在的出路——「把 X 改派给别人」，而 `work_update` 的入参里根本没有 `assignee`；
 *  2. 操作名不是可调用形态——「先 reopen」「提交一次 waive required」，模型手上的是
 *     `work_update`（带 `reopen=true`）与 `work_waive`（`constraint=required`）。
 *
 * 判据不落在措辞上，落在结构上：拒绝文里出现的每个 `work_xxx` 都在工具表里；承诺改派
 * 的词一个都不出现；`work_update` 的 schema 里确实没有 `assignee`。
 */
import { describe, expect, it } from 'vitest';

import { parseBlockReason } from '@/tool-input';
import { WORK_TOOL_NAMES, createWorkTools } from '@/tools';
import { applyWorkOperation, applyWorkOperations } from '@/tree';
import type { WorkApplyResult, WorkAssignee, WorkItem, WorkStore } from '@/types';

/** 一支带实例身份的执行者：本包只认识它有 `ref`。 */
function operator(ref: string): WorkAssignee {
  return { kind: 'extension', extKind: 'test.operator', ref, params: {} };
}

function item(id: string, over: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: `任务 ${id}`,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
    ...over,
  };
}

function seed(items: readonly WorkItem[]): readonly WorkItem[] {
  const result = applyWorkOperations(
    [],
    items.map((one) => ({ kind: 'create', item: one }) as const),
  );
  if (!result.ok) {
    throw new Error(`铺设失败：${result.code} ${result.message}`);
  }
  return result.items;
}

function start(items: readonly WorkItem[], id: string): WorkApplyResult {
  return applyWorkOperation(items, { kind: 'update', id, status: 'in_progress' });
}

function messageOf(result: WorkApplyResult): string {
  if (result.ok) {
    throw new Error('期望被拒，实际通过');
  }
  return result.message;
}

/** 每一道闸门各逼出一条拒绝正文。**覆盖面在这里列全**：漏一道，那一道的措辞就没人守。 */
function rejections(): readonly { readonly gate: string; readonly message: string }[] {
  const busy = seed([
    item('a', { assignee: operator('甲') }),
    item('b', { assignee: operator('甲') }),
  ]);
  const running = start(busy, 'a');
  if (!running.ok) {
    throw new Error('夹具失败：a 应能开工');
  }
  const required = seed([item('step1', { required: true }), item('step2')]);
  const depended = seed([item('dep'), item('x', { dependsOn: ['dep'] })]);
  const approval = seed([item('gated', { needsApproval: true })]);
  const finished = seed([item('done', { status: 'done' })]);
  const parented = seed([item('parent'), item('child', { parentId: 'parent' })]);

  return [
    { gate: 'layer-busy', message: messageOf(start(running.items, 'b')) },
    { gate: 'required', message: messageOf(start(required, 'step2')) },
    { gate: 'dependency', message: messageOf(start(depended, 'x')) },
    { gate: 'approval', message: messageOf(start(approval, 'gated')) },
    {
      gate: 'approval-settle',
      message: messageOf(
        applyWorkOperation(approval, { kind: 'update', id: 'gated', status: 'done' }),
      ),
    },
    { gate: 'terminal', message: messageOf(start(finished, 'done')) },
    {
      gate: 'open-children',
      message: messageOf(
        applyWorkOperation(parented, { kind: 'update', id: 'parent', status: 'done' }),
      ),
    },
    {
      gate: 'parent-terminal',
      message: messageOf(
        applyWorkOperation(finished, {
          kind: 'create',
          item: item('orphan', { parentId: 'done' }),
        }),
      ),
    },
    {
      gate: 'waive-reason',
      message: messageOf(
        applyWorkOperation(required, {
          kind: 'waive',
          id: 'step1',
          constraint: 'required',
          reason: '',
        }),
      ),
    },
  ];
}

/** 承诺"换人"的词。工具面上没有这条路，说出来就是指向空处。 */
const REASSIGN_WORDS = ['改派', '重新指派', '换人', '转派'];

const NEVER_TOUCHED: WorkStore = {
  load(): never {
    throw new Error('只读 schema 时不该碰存储');
  },
  apply(): never {
    throw new Error('只读 schema 时不该碰存储');
  },
};

describe('拒绝正文只指向真有的出路', () => {
  it('每一道闸门都逼出了一条正文——夹具本身没有空转', () => {
    expect(rejections().every(({ message }) => message.length > 0)).toBe(true);
  });

  it('正文里点到的每个 work_xxx 都是工具表里真有的名字', () => {
    const named = rejections().flatMap(({ gate, message }) =>
      [...message.matchAll(/work_[a-z_]+/g)].map((hit) => `${gate}: ${hit[0]}`),
    );

    // 至少有一条正文真的指了一件工具，否则这条断言对一张空表恒绿。
    expect(named.length).toBeGreaterThan(0);
    const unknown = named.filter(
      (entry) => !WORK_TOOL_NAMES.some((name) => entry.endsWith(`: ${name}`)),
    );
    expect(unknown).toEqual([]);
  });

  it('没有一条正文承诺"改派"——工具面上没有这条路', () => {
    const offenders = rejections().flatMap(({ gate, message }) =>
      REASSIGN_WORDS.filter((word) => message.includes(word)).map((word) => `${gate}: ${word}`),
    );

    expect(offenders).toEqual([]);
  });

  it('work_update 的入参里确实没有 assignee——上一条不是在守一句空话', () => {
    const tools = createWorkTools({ store: NEVER_TOUCHED, assignees: [] });
    const update = tools.find((one) => one.name === 'work_update');

    expect(update).toBeDefined();
    expect(Object.keys(update?.inputSchema.properties ?? {})).not.toContain('assignee');
  });
});

describe('审批拒绝给出的下一步照做就走得通', () => {
  /**
   * 正文里那一步要**可调用**：点名的工具真有、`blockReason` 那一格按工具自己的解析器
   * 解得出一条待审批受阻、照着落一次之后原来那次跳变放行。只在正文里写「先去审批」
   * 的话，模型手上没有任何一件工具叫「审批」，它会对着原操作原地重试。
   */
  function suggestedReason(message: string): string {
    const hit = /blockReason=([a-z-]+):/u.exec(message);
    if (hit?.[1] === undefined) {
      throw new Error('拒绝正文里没有 blockReason 这一格');
    }
    return `${hit[1]}:ap-1`;
  }

  for (const status of ['in_progress', 'done'] as const) {
    it(`被挡在 ${status} 之前时，照正文登记一次即可推进`, () => {
      const items = seed([item('gated', { needsApproval: true })]);
      const attempt = { kind: 'update', id: 'gated', status } as const;
      const message = messageOf(applyWorkOperation(items, attempt));

      expect(message).toMatch(/work_update/u);
      const reason = parseBlockReason(suggestedReason(message));
      expect(reason?.kind).toBe('awaiting-approval');
      const registered = applyWorkOperation(items, {
        kind: 'update',
        id: 'gated',
        status: 'blocked',
        ...(reason === undefined ? {} : { blockReason: reason }),
      });
      if (!registered.ok) {
        throw new Error(`登记被拒：${registered.message}`);
      }
      const after = applyWorkOperation(registered.items, attempt);
      expect(after.ok && after.items.find((one) => one.id === 'gated')?.status).toBe(status);
    });
  }
});
