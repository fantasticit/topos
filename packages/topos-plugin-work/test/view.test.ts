/**
 * 视图裁剪与注入（`topos-work-tree` §3）。
 *
 * 这里断言的全是**结构性质**，不是文案：哪些项进了视图、哪些项一条都不许进、
 * 事件里的文本与重放出来的文本是否逐字相同、树没变时会不会重复注入。
 * 渲染措辞随时可以改，改了这些用例不该红——红的必须是行为退化。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { deriveMessages } from '@core/session/derive';
import { registerModelVisibleEvent } from '@core/session/model-visible';
import type { ExtensionEvent, SessionEvent } from '@core/session/types';
import type { StoredRecord } from '@core/store/types';
import {
  buildWorkView,
  injectWorkView,
  lastVisibleWorkInjection,
  type WorkInjectionPort,
} from '@/view';
import { WORK_INJECTED_EVENT, projectWorkInjected } from '@/events';

import type { WorkItem } from '@/types';

const MASK_EVENT = 'topos-test.work-mask';
let unregisterMask: (() => void) | undefined;
let unregisterWork: (() => void) | undefined;

function mask(replacesThroughSeq: number, runId?: string): ExtensionEvent {
  return {
    type: 'extension',
    extType: MASK_EVENT,
    payload: { replacesThroughSeq, ...(runId === undefined ? {} : { runId }) },
  };
}

beforeAll(() => {
  unregisterWork = registerModelVisibleEvent(WORK_INJECTED_EVENT, projectWorkInjected);
  unregisterMask = registerModelVisibleEvent<ExtensionEvent>(MASK_EVENT, (event) => ({
    kind: 'replace',
    role: 'user',
    replacesThroughSeq: Number(event.payload.replacesThroughSeq),
    ...(typeof event.payload.runId === 'string'
      ? { audience: { runId: event.payload.runId } }
      : {}),
    content: [{ kind: 'text', text: MASK_EVENT }],
  }));
});

afterAll(() => {
  unregisterMask?.();
  unregisterWork?.();
});

function item(id: string, patch: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: `任务 ${id}`,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
    ...patch,
  };
}

/**
 * 一棵三层以上、带旁支的树。焦点是 `f`：
 *
 * ```
 * r1                     祖先
 *   a1                   祖先
 *     f      ← 焦点
 *       c1   直接子项
 *         gc 孙子 —— 不在（直接子项只取一层）
 *       c2   直接子项
 *     s1     同层兄弟
 *     s2     同层兄弟（已完成，照样在）
 *       g1   侄子 —— 不在
 *   a2       叔叔 —— 不在
 *     b1     不在
 *       b2   不在
 *         deep  受阻，埋在旁支第五层 —— 必须在
 * r2         根级旁支 —— 不在
 *   r2c      不在
 * ```
 */
function fixture(): readonly WorkItem[] {
  return [
    item('r1'),
    item('a1', { parentId: 'r1', status: 'in_progress' }),
    item('f', { parentId: 'a1', status: 'in_progress' }),
    item('c1', { parentId: 'f' }),
    item('gc', { parentId: 'c1' }),
    item('c2', { parentId: 'f' }),
    item('s1', { parentId: 'a1' }),
    item('s2', { parentId: 'a1', status: 'done' }),
    item('g1', { parentId: 's2' }),
    item('a2', { parentId: 'r1' }),
    item('b1', { parentId: 'a2' }),
    item('b2', { parentId: 'b1' }),
    item('deep', {
      parentId: 'b2',
      status: 'blocked',
      blockReason: { kind: 'awaiting-user', requestId: 'ask-1' },
    }),
    item('r2'),
    item('r2c', { parentId: 'r2', status: 'done' }),
  ];
}

function ids(items: readonly WorkItem[]): readonly string[] {
  return items.map((one) => one.id);
}

/** 一条只在内存里的会话流。发号规矩与 `EventStore` 一致：从 1 开始连续。 */
function memoryLog(seed: readonly SessionEvent[] = []): WorkInjectionPort & {
  readonly stored: StoredRecord<SessionEvent>[];
} {
  const stored: StoredRecord<SessionEvent>[] = seed.map((value, offset) => ({
    seq: offset + 1,
    value,
  }));
  return {
    stored,
    async records() {
      return stored;
    },
    async append(events: readonly SessionEvent[]) {
      const from = stored.length + 1;
      for (const [offset, value] of events.entries()) {
        stored.push({ seq: from + offset, value });
      }
      return { from, to: from + events.length - 1 };
    },
  };
}

function injectedEvents(log: { readonly stored: StoredRecord<SessionEvent>[] }): SessionEvent[] {
  return log.stored.map((record) => record.value).filter((one) => one.type === 'work.injected');
}

describe('work/view 裁剪范围', () => {
  it('恰好是「焦点 + 祖先链 + 同层兄弟 + 直接子项 + 全部受阻项」之并，按树序排列', () => {
    const view = buildWorkView(fixture(), { focusId: 'f' });

    // 逐个标识全等：多一项少一项都红。侄子 g1、叔叔 a2、旁支 b1/b2、另一棵根 r2/r2c 全在外面。
    expect(ids(view.items)).toEqual(['r1', 'a1', 'f', 'c1', 'c2', 's1', 's2', 'deep']);
    expect(view.focusId).toBe('f');
  });

  it('同层兄弟按位置取，不按状态过滤——已完成的兄弟照样在', () => {
    const view = buildWorkView(fixture(), { focusId: 'f' });

    expect(ids(view.items)).toContain('s2');
    expect(view.items.find((one) => one.id === 's2')?.status).toBe('done');
  });

  it('受阻项无论埋多深都出现，且与焦点在哪一支无关', () => {
    // 焦点换到与 deep 完全无关的另一支，deep 仍然必须在。
    const view = buildWorkView(fixture(), { focusId: 'c1' });

    expect(ids(view.items)).toContain('deep');
    // 顺带钉住裁剪面：c1 的祖先链 + 同层兄弟 + 直接子项 gc + 受阻项。
    expect(ids(view.items)).toEqual(['r1', 'a1', 'f', 'c1', 'gc', 'c2', 'deep']);
  });

  it('根级焦点的同层兄弟是其他根项', () => {
    const view = buildWorkView(fixture(), { focusId: 'r1' });

    expect(ids(view.items)).toEqual(['r1', 'a1', 'a2', 'deep', 'r2']);
  });
});

describe('work/view 作用域', () => {
  it('工作区作用域的项一条都不自动注入，哪怕它受阻', () => {
    const workspace: WorkItem[] = [];
    for (let index = 0; index < 200; index += 1) {
      workspace.push(
        item(`ws-${index}`, {
          scope: 'workspace',
          status: index % 5 === 0 ? 'blocked' : 'pending',
          blockReason:
            index % 5 === 0 ? { kind: 'awaiting-approval', approvalId: `ap-${index}` } : undefined,
        }),
      );
    }

    const view = buildWorkView([...fixture(), ...workspace], { focusId: 'f' });

    // 裁剪结果与"根本没有这 200 项"时逐条相同。
    expect(ids(view.items)).toEqual(['r1', 'a1', 'f', 'c1', 'c2', 's1', 's2', 'deep']);
    // 文本里也不许漏出来——泄漏最可能发生在渲染那一层。
    expect(view.text).not.toContain('ws-');
  });

  it('作用域排除**豁免焦点与祖先链**：工作区级的祖先照样进视图，否则树上会出现空洞', () => {
    const items = [item('root-ws', { scope: 'workspace' }), item('kid', { parentId: 'root-ws' })];

    const view = buildWorkView(items, { focusId: 'kid' });

    // spec 那条 MUST NOT 要防的是**批量**（scenario 写的是「大量跨会话工作项」），
    // 而祖先链恒为一条链、不是背景噪声。漏掉它，模型看到的是一个"父项不存在"的孤儿。
    expect(ids(view.items)).toEqual(['root-ws', 'kid']);
  });

  it('豁免只到焦点这条链为止：工作区级的兄弟与旁支仍然一条都不进', () => {
    const items = [
      item('root-ws', { scope: 'workspace' }),
      item('kid', { parentId: 'root-ws' }),
      // 焦点的兄弟，工作区级——它不在祖先链上，照旧被挡。
      item('kid-ws', { parentId: 'root-ws', scope: 'workspace' }),
      // 完全无关的一支，工作区级且受阻——"全部受阻项"也压不过作用域过滤。
      item('other-ws', { scope: 'workspace', status: 'blocked' }),
    ];

    const view = buildWorkView(items, { focusId: 'kid' });

    expect(ids(view.items)).toEqual(['root-ws', 'kid']);
  });
});

describe('work/view 豁免标记', () => {
  it('被豁免过的项在注入文本里看得出来——被豁免的约束名在场', () => {
    const items = fixture().map((one): WorkItem =>
      one.id === 's1'
        ? { ...one, required: true, waivers: [{ constraint: 'required', reason: '依赖永久下线' }] }
        : one,
    );

    const view = buildWorkView(items, { focusId: 'f' });

    // 断言的是"标记在场"这个结构性事实：被豁免的那条约束的名字必须出现。
    // 只落盘不呈现等于没留痕，而这段文本就是模型与用户在这一步看得见的全部内容。
    expect(view.text).toContain('required');
  });

  it('没有豁免时不凭空冒出标记', () => {
    // 无条件渲染一句"已豁免"会让标记失去全部信息量，也让下一条幂等用例变成永真。
    expect(buildWorkView(fixture(), { focusId: 'f' }).text).not.toContain('required');
  });

  it('豁免落在视图外的项上时不进文本——裁剪面没有因为豁免被撑开', () => {
    const items = fixture().map((one): WorkItem =>
      one.id === 'g1'
        ? { ...one, required: true, waivers: [{ constraint: 'required', reason: '不该被看见' }] }
        : one,
    );

    const view = buildWorkView(items, { focusId: 'f' });

    expect(ids(view.items)).toEqual(['r1', 'a1', 'f', 'c1', 'c2', 's1', 's2', 'deep']);
    expect(view.text).not.toContain('required');
  });

  it('多条豁免逐条呈现，不是只露出第一条', () => {
    const items = fixture().map((one): WorkItem =>
      one.id === 's1'
        ? {
            ...one,
            required: true,
            waivers: [
              { constraint: 'required', reason: '依赖永久下线' },
              { constraint: 'open-children', reason: '这条线整体作废' },
            ],
          }
        : one,
    );

    const view = buildWorkView(items, { focusId: 'f' });

    expect(view.text).toContain('required');
    expect(view.text).toContain('open-children');
  });
});

describe('work/view 焦点解析', () => {
  it('未指定焦点时取树序里第一个进行中的项', () => {
    const view = buildWorkView(fixture());

    expect(view.focusId).toBe('a1');
  });

  it('没有进行中的项时取树序里第一个待办项', () => {
    const items = [item('x', { status: 'done' }), item('y'), item('z')];

    expect(buildWorkView(items).focusId).toBe('y');
  });

  it('给了一个不存在的焦点标识时回退到缺省选择，而不是抛异常', () => {
    const view = buildWorkView(fixture(), { focusId: '不存在' });

    expect(view.focusId).toBe('a1');
  });

  /*
   * **自动回退的焦点不许跨作用域。**
   *
   * 实测事故：一个刚开的会话里，半个月前卡在等用户应答的 `#ledger-system`（工作区级、
   * 受阻）成了「当前焦点」，而用户刚发的是一件毫不相干的新任务。这条项随后靠"焦点与
   * 祖先链豁免作用域过滤"进了视图——于是模型看到的第一段上下文，是另一件事。
   *
   * 显式给的焦点不受这条限制：那是调用方的决定（用户回答完那次追问、要接着做它）。
   */
  it('自动回退不把工作区级的项选成焦点', () => {
    const items = [
      item('ws-blocked', {
        scope: 'workspace',
        status: 'blocked',
        blockReason: { kind: 'awaiting-user', requestId: 'r-1' },
      }),
    ];
    const view = buildWorkView(items);

    expect(view.focusId).toBeUndefined();
    expect(view.text).toBe('');
  });

  it('显式指定时工作区级的项照样当得成焦点', () => {
    const items = [item('ws-blocked', { scope: 'workspace', status: 'blocked' })];

    expect(buildWorkView(items, { focusId: 'ws-blocked' }).focusId).toBe('ws-blocked');
  });

  it('自动回退在会话级的项里照旧按进行中 → 待办 → 受阻取', () => {
    const items = [
      item('ws', { scope: 'workspace', status: 'in_progress' }),
      item('s-blocked', { status: 'blocked' }),
      item('s-pending', { status: 'pending' }),
    ];

    expect(buildWorkView(items).focusId).toBe('s-pending');
  });

  it('全部项都已终结时没有焦点，视图为空', () => {
    const items = [item('x', { status: 'done' }), item('y', { status: 'cancelled' })];
    const view = buildWorkView(items);

    expect(view.focusId).toBeUndefined();
    expect(view.items).toEqual([]);
    expect(view.text).toBe('');
  });
});

describe('work/view 终态原因', () => {
  /*
   * **失败原因必须进注入文本。**
   *
   * 实测事故：两条成员工作项建出来即失败，成因写在 `terminalReason` 上（"专家声明了
   * 未注册的工具：apply_patch"），而注入给团长的只有一句 `[失败]`。团长因此**猜**了一句
   * "团队执行通道此刻没有真正承接任务"，然后改成自己干——一次配置错误被读成了能力不足。
   *
   * 这一段此前是只写字段（`display.ts` 写着"写进去了，没有任何人读得到"）。
   */
  it('失败与取消的项把收场原因带进文本', () => {
    const items = [
      item('root'),
      item('kid', { parentId: 'root', status: 'failed', terminalReason: '专家配置有误' }),
    ];

    const view = buildWorkView(items, { focusId: 'root' });

    expect(view.text).toContain('专家配置有误');
  });

  it('已完成的项不摆收场原因——那不是一件要处理的事', () => {
    const items = [
      item('root'),
      item('kid', { parentId: 'root', status: 'done', terminalReason: '顺利收尾' }),
    ];

    expect(buildWorkView(items, { focusId: 'root' }).text).not.toContain('顺利收尾');
  });

  /*
   * 那句话可以非常长（实测那一条把本次装配可用的**全部** 130 个工具名列了一遍，
   * 四千多字）。整段塞进每一步的注入里，是拿上下文预算换一件已经说清楚的事。
   */
  it('过长的收场原因按上限截断', () => {
    const items = [
      item('root'),
      item('kid', { parentId: 'root', status: 'failed', terminalReason: 'x'.repeat(1000) }),
    ];

    const view = buildWorkView(items, { focusId: 'root' });

    expect(view.text).toContain('…');
    expect(view.text.length).toBeLessThan(600);
  });
});

describe('work/view 注入落事件', () => {
  it('注入的全部文本写在事件里，重放出来逐字相同', async () => {
    const log = memoryLog();
    const result = await injectWorkView({ log, items: fixture(), focusId: 'f' });

    expect(result.injected).toBe(true);

    const events = injectedEvents(log);
    expect(events).toHaveLength(1);
    const event = events[0];
    if (event?.type !== 'work.injected') {
      throw new Error('应当落下一条 work.injected 事件');
    }
    // 事件正文 === 视图文本：投影不得在派生时再拼任何前缀（design §7 推论一）。
    expect(event.text).toBe(result.view.text);

    const history = deriveMessages('sess-1', log.stored);
    const message = history.messages.find((one) => one.origin.sourceType === 'work.injected');
    expect(message?.content).toEqual([{ kind: 'text', text: result.view.text }]);
  });

  it('视图里的标识落在结构化字段上，不靠解析正文', async () => {
    const log = memoryLog();
    const result = await injectWorkView({ log, items: fixture(), focusId: 'f' });
    const event = injectedEvents(log)[0];

    if (event?.type !== 'work.injected') {
      throw new Error('应当落下一条 work.injected 事件');
    }
    expect(event.workIds).toEqual(ids(result.view.items));
  });

  it('空树不注入——不往上下文里塞一句"当前没有工作项"', async () => {
    const log = memoryLog();
    const result = await injectWorkView({ log, items: [] });

    expect(result.injected).toBe(false);
    expect(log.stored).toEqual([]);
  });

  it('只剩工作区项时注入焦点那一条——模型正在做的事不该对它自己不可见', async () => {
    const log = memoryLog();
    const result = await injectWorkView({
      log,
      items: [item('ws-1', { scope: 'workspace' })],
    });

    // 它是焦点（唯一的待办），因此落在豁免里。这不是"批量灌入"：能进来的
    // 只有焦点及其祖先链，恒为一条链。若连它都不注入，模型会在推进一件
    // 自己完全看不见的事——那比多一行更糟。
    expect(result.injected).toBe(true);
    expect(injectedEvents(log)).toHaveLength(1);
  });

  it('工作区项既不是焦点也不在祖先链上时，仍然一条都不注入', async () => {
    const log = memoryLog();
    const result = await injectWorkView({
      log,
      // 全部已完成 → 没有焦点 → 豁免为空 → 作用域过滤照旧生效。
      items: [item('ws-1', { scope: 'workspace', status: 'done' })],
    });

    expect(result.injected).toBe(false);
    expect(injectedEvents(log)).toEqual([]);
  });
});

describe('work/view 幂等', () => {
  it('树没有变化时不重复注入', async () => {
    const log = memoryLog();
    const items = fixture();

    await injectWorkView({ log, items, focusId: 'f' });
    const second = await injectWorkView({ log, items, focusId: 'f' });

    expect(second.injected).toBe(false);
    expect(injectedEvents(log)).toHaveLength(1);
  });

  it('标题变了要重新注入——指纹覆盖模型看得见的内容，不只是状态', async () => {
    const log = memoryLog();
    await injectWorkView({ log, items: fixture(), focusId: 'f' });

    const renamed = fixture().map((one): WorkItem =>
      one.id === 's1' ? { ...one, title: '改了个名' } : one,
    );
    const second = await injectWorkView({ log, items: renamed, focusId: 'f' });

    expect(second.injected).toBe(true);
    expect(injectedEvents(log)).toHaveLength(2);
  });

  it('焦点移动要重新注入', async () => {
    const log = memoryLog();
    await injectWorkView({ log, items: fixture(), focusId: 'f' });

    const second = await injectWorkView({ log, items: fixture(), focusId: 'c1' });

    expect(second.injected).toBe(true);
  });

  it('状态变了要重新注入', async () => {
    const log = memoryLog();
    await injectWorkView({ log, items: fixture(), focusId: 'f' });

    const advanced = fixture().map((one): WorkItem =>
      one.id === 'c1' ? { ...one, status: 'done' } : one,
    );
    const second = await injectWorkView({ log, items: advanced, focusId: 'f' });

    expect(second.injected).toBe(true);
  });

  it('多了一条豁免要重新注入——指纹取自渲染文本，树变了就该重发', async () => {
    const log = memoryLog();
    await injectWorkView({ log, items: fixture(), focusId: 'f' });

    const waived = fixture().map((one): WorkItem =>
      one.id === 's1'
        ? { ...one, required: true, waivers: [{ constraint: 'required', reason: '依赖永久下线' }] }
        : one,
    );
    const second = await injectWorkView({ log, items: waived, focusId: 'f' });

    expect(second.injected).toBe(true);
    expect(injectedEvents(log)).toHaveLength(2);
  });

  it('判据是内容指纹而非"这个进程注入过没有"：换一份日志副本（fork）照样跳过', async () => {
    const origin = memoryLog();
    await injectWorkView({ log: origin, items: fixture(), focusId: 'f' });

    // fork：复制种子事件而不是共享任何进程内状态。
    const forked = memoryLog(origin.stored.map((record) => record.value));
    const result = await injectWorkView({ log: forked, items: fixture(), focusId: 'f' });

    expect(result.injected).toBe(false);
    expect(injectedEvents(forked)).toHaveLength(1);
  });

  it('内容变回上上次的形态仍要注入——比的是"最近一次可见的注入"', async () => {
    const log = memoryLog();
    const original = fixture();
    await injectWorkView({ log, items: original, focusId: 'f' });

    const changed = original.map((one): WorkItem =>
      one.id === 'c1' ? { ...one, status: 'done' } : one,
    );
    await injectWorkView({ log, items: changed, focusId: 'f' });
    const third = await injectWorkView({ log, items: original, focusId: 'f' });

    expect(third.injected).toBe(true);
    expect(injectedEvents(log)).toHaveLength(3);
  });

  it('上一条注入被压缩顶掉后，同一棵树也要重新注入', async () => {
    const log = memoryLog();
    await injectWorkView({ log, items: fixture(), focusId: 'f' });
    await log.append([mask(log.stored.length)]);

    const result = await injectWorkView({ log, items: fixture(), focusId: 'f' });

    expect(result.injected).toBe(true);
    expect(injectedEvents(log)).toHaveLength(2);
  });

  it('lastVisibleWorkInjection 只认压缩边界之后那条注入', () => {
    const records: StoredRecord<SessionEvent>[] = [
      { seq: 1, value: { type: 'work.injected', text: '旧的' } },
      { seq: 2, value: mask(1) },
      { seq: 3, value: { type: 'work.injected', text: '新的' } },
    ];

    expect(lastVisibleWorkInjection(records)).toBe('新的');
    expect(lastVisibleWorkInjection(records.slice(0, 2))).toBeUndefined();
  });

  it('其他运行的受限遮蔽不影响本运行的幂等指纹', async () => {
    const log = memoryLog();
    await injectWorkView({
      log,
      items: fixture(),
      focusId: 'f',
      audience: { runId: 'run-b' },
    });
    await log.append([mask(log.stored.length, 'run-a')]);

    const result = await injectWorkView({
      log,
      items: fixture(),
      focusId: 'f',
      audience: { runId: 'run-b' },
    });

    expect(result).toMatchObject({ injected: false, skipped: 'unchanged' });
    expect(injectedEvents(log)).toHaveLength(1);
    expect(lastVisibleWorkInjection(log.stored, { runId: 'run-a' })).toBeUndefined();
    expect(lastVisibleWorkInjection(log.stored, { runId: 'run-b' })).toBe(result.view.text);
  });
});

/**
 * 依赖声明的呈现（`topos-team-activity` 一期）。
 *
 * 守的是本文件那条既有纪律在依赖上的同一条：**标识必须出现在文本里**。
 * 一句「在等依赖」不告诉模型它在等**哪一项**，而它下一步唯一能做的事就是去看那一项。
 *
 * 断言一律取**视图外**那些项的标识（`g1` / `r2c` 在裁剪面之外），因此文本里出现它们
 * 只可能来自依赖那一行——用视图内的兄弟当前置的话，这些断言会因为那一项自己在场而假绿。
 */
function withDependsOn(id: string, deps: readonly string[]): readonly WorkItem[] {
  return fixture().map((one): WorkItem => (one.id === id ? { ...one, dependsOn: deps } : one));
}

describe('work/view 依赖声明', () => {
  it('逐个点名它在等谁——每一个前置的标识都在文本里', () => {
    const view = buildWorkView(withDependsOn('f', ['g1', 'r2c']), { focusId: 'f' });

    expect(view.text).toContain('#g1');
    expect(view.text).toContain('#r2c');
  });

  it('没有声明时这些标识一个都不出现——依赖那一行不是无条件渲染的', () => {
    const view = buildWorkView(fixture(), { focusId: 'f' });

    expect(view.text).not.toContain('#g1');
    expect(view.text).not.toContain('#r2c');
  });

  it('按声明顺序，不重排——顺序就是「此刻卡在谁」的取法（design D2）', () => {
    const forward = buildWorkView(withDependsOn('f', ['g1', 'r2c']), { focusId: 'f' }).text;
    const backward = buildWorkView(withDependsOn('f', ['r2c', 'g1']), { focusId: 'f' }).text;

    expect(forward.indexOf('#g1')).toBeLessThan(forward.indexOf('#r2c'));
    expect(backward.indexOf('#r2c')).toBeLessThan(backward.indexOf('#g1'));
  });

  it('前置此刻的状态在场：同一份声明下，前置完成了与永久失败了不是同一段文本', () => {
    const items = withDependsOn('f', ['g1']);
    const withStatus = (status: WorkItem['status']): string =>
      buildWorkView(
        items.map((one): WorkItem => (one.id === 'g1' ? { ...one, status } : one)),
        { focusId: 'f' },
      ).text;

    // 判据是 done：一条 failed 的前置永远不会满足，那是唯一一种"再等下去毫无意义、
    // 只能豁免"的形状。只写标识的话，它与"还没轮到"在模型眼里长得一模一样。
    expect(withStatus('done')).not.toBe(withStatus('failed'));
    expect(withStatus('done')).not.toBe(withStatus('pending'));
  });

  it('解析不到的前置照样点名，不被静默省略——运行期它按未满足处理', () => {
    const view = buildWorkView(withDependsOn('f', ['查无此项']), { focusId: 'f' });

    expect(view.text).toContain('查无此项');
  });

  it('声明落在视图外的项上时不进文本——裁剪面没有因为依赖被撑开', () => {
    const view = buildWorkView(withDependsOn('g1', ['r2c']), { focusId: 'f' });

    expect(ids(view.items)).toEqual(['r1', 'a1', 'f', 'c1', 'c2', 's1', 's2', 'deep']);
    expect(view.text).not.toContain('#r2c');
  });

  it('前置落 done 之后要重新注入——指纹覆盖依赖，否则模型手上的树永远停在"还在等"', async () => {
    const log = memoryLog();
    const items = withDependsOn('f', ['g1']);
    await injectWorkView({ log, items, focusId: 'f' });

    const settled = items.map((one): WorkItem =>
      one.id === 'g1' ? { ...one, status: 'done' } : one,
    );
    const second = await injectWorkView({ log, items: settled, focusId: 'f' });

    expect(second.injected).toBe(true);
    expect(injectedEvents(log)).toHaveLength(2);
  });
});
