// @vitest-environment jsdom
/**
 * **定时任务编辑页的纯逻辑那一半**：草稿形状、逐条校验、草稿 → 任务载荷。
 *
 * 这一层要守的东西只有一句话：**存储层 fail-closed 拒掉的每一条，用户在按保存之前
 * 就该看见**（`@topos/plugin-automation` 的 `store.ts` 解析层）。那边拒了界面不拒，
 * 用户得到的是一条填完、点了保存、然后弹一条错的表单；两边判据漂开的话，更坏的形态是
 * 界面拒了而存储不拒——那等于界面自己发明了一条规矩。
 *
 * 因此下面每一条用例都对着 `store.ts` 里的一个判据写，且**上下界取同一组数**。
 */
import { describe, expect, it } from 'vitest';

import { SANDBOX_MODE_LABELS } from '@topos/ui/shared/lib/sandbox-labels.js';

import {
  AUTOMATION_APPROVED_MODES,
  AUTOMATION_APPROVED_MODE_LABELS,
  AUTOMATION_APPROVED_MODE_OPTIONS,
  automationDraftOf,
  automationIssuesOf,
  automationTaskOf,
  emptyAutomationDraft,
  type AutomationDraft,
} from '@/surface/model/automation-draft.js';

const SHANGHAI = 'Asia/Shanghai';

/** 一份填好的、挑不出毛病的草稿。每条用例只改它的一格。 */
function goodDraft(patch: Partial<AutomationDraft> = {}): AutomationDraft {
  return {
    ...emptyAutomationDraft(SHANGHAI),
    name: '每日晨报',
    prompt: '汇总昨天的构建失败并给出结论。',
    ...patch,
  };
}

const fieldsOf = (issues: ReturnType<typeof automationIssuesOf>): readonly string[] =>
  issues.map((issue) => issue.field);

describe('缺省草稿：fail-closed 的那一档', () => {
  /*
   * 缺省取最窄的一档，与 `readApprovedMode` 的 `value === undefined → 'read-only'`
   * 是同一个决定。缺省给宽的那一档意味着用户一路回车就得到一条能写盘的无人值守任务。
   */
  it('预批准缺省是最窄的那一档', () => {
    expect(emptyAutomationDraft(SHANGHAI).approvedMode).toBe('read-only');
  });

  /** 宽限窗缺省 300 秒，与 `DEFAULT_AUTOMATION_GRACE_SECONDS` 同一个数。 */
  it('宽限窗缺省是 300 秒', () => {
    expect(emptyAutomationDraft(SHANGHAI).graceSeconds).toBe('300');
  });

  /** 时区缺省用传进来的那一个：界面不在这里读一次本机时区（理由与 store 的注入同源）。 */
  it('时区取调用方给的那一个', () => {
    expect(emptyAutomationDraft('America/Los_Angeles').timeZone).toBe('America/Los_Angeles');
  });

  /*
   * **新建时缺省是启用的，而这与存储层的 fail-closed 并不矛盾。**
   *
   * 存储层那条缺省（缺 `enabled` 视为未启用）管的是**一份没写明要启用的文档**——沉默
   * 不该被读成"让它在无人值守时跑起来"。而这里是另一件事：用户在界面上填完一张表、
   * 按下了保存，载荷里 `enabled` 永远显式带着一个值（真或假），存储层那条缺省根本
   * 轮不到它。缺省关掉的代价是新建出来的每一条任务都停着，而"再去哪里把它打开"是
   * 用户猜不到的第二步——这一格就在编辑页上，他要停用随时拨得回去。
   */
  it('新草稿是启用的', () => {
    expect(emptyAutomationDraft(SHANGHAI).enabled).toBe(true);
  });
});

describe('逐条校验：与存储层同一组判据', () => {
  it('名称与提示词都必须是非空文本', () => {
    expect(fieldsOf(automationIssuesOf(goodDraft({ name: '  ' })))).toEqual(['name']);
    expect(fieldsOf(automationIssuesOf(goodDraft({ prompt: '' })))).toEqual(['prompt']);
  });

  it('填好的草稿一条毛病都挑不出来', () => {
    expect(automationIssuesOf(goodDraft())).toEqual([]);
  });

  /** `readTimeZone`：拼错的时区当场拒，不许安静退回本机时区。 */
  it('时区名认不出来时当场报出来', () => {
    expect(fieldsOf(automationIssuesOf(goodDraft({ timeZone: 'Asia/Shangzhou' })))).toEqual([
      'timeZone',
    ]);
    expect(fieldsOf(automationIssuesOf(goodDraft({ timeZone: '' })))).toEqual(['timeZone']);
  });

  /** `readApprovedMode`：`danger-full-access` 在解析层就被拒，界面同样拒。 */
  it('完全访问这一档不接受预先批准', () => {
    expect(fieldsOf(automationIssuesOf(goodDraft({ approvedMode: 'danger-full-access' })))).toEqual(
      ['approvedMode'],
    );
  });

  it('预批准只有两档可选，完全访问不在其中', () => {
    expect(AUTOMATION_APPROVED_MODE_OPTIONS.map((option) => option.value)).toEqual([
      'read-only',
      'workspace-write',
    ]);
  });

  it('两档名称取自共享执行权限词表', () => {
    for (const mode of AUTOMATION_APPROVED_MODES) {
      expect(AUTOMATION_APPROVED_MODE_LABELS[mode]).toBe(SANDBOX_MODE_LABELS[mode]);
    }
  });

  /** 每一档都得说清"它允许这条任务在无人看管时做什么"，不能只有一个内部标识。 */
  it('每一档都带一句说明', () => {
    for (const option of AUTOMATION_APPROVED_MODE_OPTIONS) {
      expect(option.label.length).toBeGreaterThan(0);
      expect(option.detail.length).toBeGreaterThan(0);
      expect(option.label).not.toBe(option.value);
    }
  });

  /** `readTimeOfDay`：小时 0–23、分钟 0–59，越界一律拒。 */
  it('时刻越界当场报出来', () => {
    expect(fieldsOf(automationIssuesOf(goodDraft({ hour: '24' })))).toEqual(['hour']);
    expect(fieldsOf(automationIssuesOf(goodDraft({ hour: '-1' })))).toEqual(['hour']);
    expect(fieldsOf(automationIssuesOf(goodDraft({ minute: '60' })))).toEqual(['minute']);
    expect(fieldsOf(automationIssuesOf(goodDraft({ hour: '9.5' })))).toEqual(['hour']);
    expect(automationIssuesOf(goodDraft({ hour: '23', minute: '59' }))).toEqual([]);
    expect(automationIssuesOf(goodDraft({ hour: '0', minute: '0' }))).toEqual([]);
  });

  /** `readCadence`：每月的日期 1–31。 */
  it('每月的日期越界当场报出来', () => {
    const monthly = { calendarUnit: 'monthly' as const };
    expect(fieldsOf(automationIssuesOf(goodDraft({ ...monthly, dayOfMonth: '0' })))).toEqual([
      'dayOfMonth',
    ]);
    expect(fieldsOf(automationIssuesOf(goodDraft({ ...monthly, dayOfMonth: '32' })))).toEqual([
      'dayOfMonth',
    ]);
    expect(automationIssuesOf(goodDraft({ ...monthly, dayOfMonth: '31' }))).toEqual([]);
  });

  it('每周的星期只有七个', () => {
    const weekly = { calendarUnit: 'weekly' as const };
    expect(fieldsOf(automationIssuesOf(goodDraft({ ...weekly, weekday: 7 })))).toEqual(['weekday']);
    expect(automationIssuesOf(goodDraft({ ...weekly, weekday: 6 }))).toEqual([]);
  });

  /**
   * **只校验当前那一档**。
   *
   * 三个页签共用一份草稿，另外两档里必然留着上一次填的东西（甚至是缺省值）。
   * 把它们一起校验，用户会看到一条自己根本没在编辑的字段挡着保存，而那一格
   * 在屏幕上是隐藏的——一个找不到出口的死表单。
   */
  it('隐藏页签里的值不参与校验', () => {
    const draft = goodDraft({ triggerKind: 'interval', hour: '99', dayOfMonth: '77' });
    expect(automationIssuesOf(draft)).toEqual([]);
  });

  /** `readTrigger` 的间隔：正整数，上界与 `schedule.ts` 的 `assertValidTrigger` 同一个数。 */
  it('间隔必须是正整数', () => {
    const interval = { triggerKind: 'interval' as const };
    expect(fieldsOf(automationIssuesOf(goodDraft({ ...interval, intervalEvery: '0' })))).toEqual([
      'intervalEvery',
    ]);
    expect(fieldsOf(automationIssuesOf(goodDraft({ ...interval, intervalEvery: '-3' })))).toEqual([
      'intervalEvery',
    ]);
    expect(fieldsOf(automationIssuesOf(goodDraft({ ...interval, intervalEvery: '1.5' })))).toEqual([
      'intervalEvery',
    ]);
    expect(
      fieldsOf(automationIssuesOf(goodDraft({ ...interval, intervalEvery: '100001' }))),
    ).toEqual(['intervalEvery']);
    expect(automationIssuesOf(goodDraft({ ...interval, intervalEvery: '1' }))).toEqual([]);
  });

  /** `readGraceSeconds`：0 到 86400 的整秒数。 */
  it('宽限窗必须落在 0 到 86400 之间', () => {
    expect(fieldsOf(automationIssuesOf(goodDraft({ graceSeconds: '-1' })))).toEqual([
      'graceSeconds',
    ]);
    expect(fieldsOf(automationIssuesOf(goodDraft({ graceSeconds: '86401' })))).toEqual([
      'graceSeconds',
    ]);
    expect(fieldsOf(automationIssuesOf(goodDraft({ graceSeconds: '' })))).toEqual(['graceSeconds']);
    expect(automationIssuesOf(goodDraft({ graceSeconds: '0' }))).toEqual([]);
    expect(automationIssuesOf(goodDraft({ graceSeconds: '86400' }))).toEqual([]);
  });

  /** `readLocalDate`：写成 `YYYY-MM-DD` 且那一天真实存在。 */
  it('生效区间的日期必须真实存在', () => {
    expect(fieldsOf(automationIssuesOf(goodDraft({ fromDate: '2026-02-30' })))).toEqual([
      'fromDate',
    ]);
    expect(fieldsOf(automationIssuesOf(goodDraft({ untilDate: '2026/03/01' })))).toEqual([
      'untilDate',
    ]);
    expect(automationIssuesOf(goodDraft({ fromDate: '2026-02-28' }))).toEqual([]);
  });

  /** `readEffectiveRange`：起点晚于终点的任务永远不会触发。 */
  it('生效区间的起点不许晚于终点', () => {
    const draft = goodDraft({ fromDate: '2026-03-02', untilDate: '2026-03-01' });
    expect(fieldsOf(automationIssuesOf(draft))).toEqual(['effectiveRange']);
  });

  it('生效区间留空即始终生效', () => {
    expect(automationIssuesOf(goodDraft({ fromDate: '', untilDate: '' }))).toEqual([]);
  });

  it('单次那一档要有一个真实存在的日期', () => {
    const once = { triggerKind: 'once' as const };
    expect(fieldsOf(automationIssuesOf(goodDraft({ ...once, onceDate: '' })))).toEqual([
      'onceDate',
    ]);
    expect(fieldsOf(automationIssuesOf(goodDraft({ ...once, onceDate: '2026-02-30' })))).toEqual([
      'onceDate',
    ]);
    expect(automationIssuesOf(goodDraft({ ...once, onceDate: '2026-03-01' }))).toEqual([]);
  });
});

describe('草稿 → 任务载荷', () => {
  const NOW = Date.UTC(2026, 2, 1, 0, 0, 0);

  it('挑得出毛病时交不出载荷', () => {
    expect(automationTaskOf(goodDraft({ name: '' }), NOW)).toBeNull();
  });

  it('周期那一档按每天 / 每周 / 每月三种形状交出去', () => {
    const at = { hour: '9', minute: '5' };
    expect(automationTaskOf(goodDraft({ ...at }), NOW)?.trigger).toEqual({
      kind: 'calendar',
      cadence: { unit: 'daily' },
      at: { hour: 9, minute: 5 },
    });
    expect(
      automationTaskOf(goodDraft({ ...at, calendarUnit: 'weekly', weekday: 3 }), NOW)?.trigger,
    ).toEqual({
      kind: 'calendar',
      cadence: { unit: 'weekly', weekday: 3 },
      at: { hour: 9, minute: 5 },
    });
    expect(
      automationTaskOf(goodDraft({ ...at, calendarUnit: 'monthly', dayOfMonth: '28' }), NOW)
        ?.trigger,
    ).toEqual({
      kind: 'calendar',
      cadence: { unit: 'monthly', dayOfMonth: 28 },
      at: { hour: 9, minute: 5 },
    });
  });

  /**
   * **相位锚点由界面定，用户不填它。**
   *
   * 定成"严格晚于此刻的那一格网格点"，两条理由都可测：
   *  1. 锚点是周期的整数倍 → 窗口序列永远落在同一张网格上。改个名字重存一次，
   *     窗口起点不动；而 `idempotencyKeyOf` 键在窗口起点上，锚点跟着保存时刻走的话，
   *     一次无关编辑就把已经跑过的窗口全部变成没跑过的新窗口。
   *  2. 取**严格晚于**而不是当前那一格：当前那一格在过去，且落在缺省 300 秒宽限窗内时，
   *     一条刚保存的任务会立刻被判为"到点"。保存不是运行。
   */
  it('按间隔那一档的相位锚点落在周期的整数倍上，且严格晚于此刻', () => {
    const period = 30 * 60_000;
    for (const now of [period * 100, period * 100 + 1, period * 100 + period - 1]) {
      const task = automationTaskOf(
        goodDraft({ triggerKind: 'interval', intervalEvery: '30', intervalUnit: 'minutes' }),
        now,
      );
      expect(task?.trigger).toEqual({
        kind: 'interval',
        every: 30,
        unit: 'minutes',
        anchorEpochMs: period * 101,
      });
    }
  });

  it('小时档的周期按小时算', () => {
    const task = automationTaskOf(
      goodDraft({ triggerKind: 'interval', intervalEvery: '6', intervalUnit: 'hours' }),
      Date.UTC(2026, 2, 1, 3, 17),
    );
    expect(task?.trigger).toEqual({
      kind: 'interval',
      every: 6,
      unit: 'hours',
      anchorEpochMs: Date.UTC(2026, 2, 1, 6, 0),
    });
  });

  /** 单次那一档：用户填的是本地时刻，落盘的是绝对时刻，换算按任务自己的时区。 */
  it('单次那一档按所选时区把本地时刻换算成绝对时刻', () => {
    const task = automationTaskOf(
      goodDraft({ triggerKind: 'once', onceDate: '2026-03-01', hour: '9', minute: '30' }),
      NOW,
    );
    expect(task?.trigger).toEqual({ kind: 'once', atEpochMs: Date.UTC(2026, 2, 1, 1, 30) });
  });

  /*
   * 回拨那一小时出现两次，取第一次。
   *
   * **这两条现在验的是插件包那份实现**（`@topos/plugin-automation` 的
   * `resolveLocalDateTime`），不再是界面自己重写的那一份——那份已经删掉了。取第二次
   * 只是把窗口整体推晚一小时，没有任何好处；而"两次都要"是多跑一次，模型配额、
   * 对外写入、桌面通知统统翻倍。
   *
   * 咬的是绝对时刻常量而不是"再算一遍"：拿同一个函数算出期望值等于什么都没验。
   * **它俩杀得死"算错"，杀不死"又抄了一份算得一样的"**——后者由
   * `automation-time-merge.test.ts` 那条同一性判据接着守。
   */
  it('夏令时回拨造成的重复时刻取第一次', () => {
    const task = automationTaskOf(
      goodDraft({
        triggerKind: 'once',
        timeZone: 'America/Los_Angeles',
        onceDate: '2026-11-01',
        hour: '1',
        minute: '30',
      }),
      NOW,
    );
    expect(task?.trigger).toEqual({ kind: 'once', atEpochMs: Date.UTC(2026, 10, 1, 8, 30) });
  });

  /**
   * 前拨吞掉的那一小时顺移到跳变后的第一瞬——静默不跑是无人值守最坏的失败：一年一次、
   * 不声不响地漏掉一天，用户只会以为任务坏了。判据同上，验的是插件包那一份。
   */
  it('夏令时前拨吞掉的时刻顺移到跳变那一瞬', () => {
    const task = automationTaskOf(
      goodDraft({
        triggerKind: 'once',
        timeZone: 'America/Los_Angeles',
        onceDate: '2026-03-08',
        hour: '2',
        minute: '30',
      }),
      NOW,
    );
    expect(task?.trigger).toEqual({ kind: 'once', atEpochMs: Date.UTC(2026, 2, 8, 10, 0) });
  });

  /** 生效区间留空写成两个 `null`，不是"没有这个键"——缺省摆在明处，人读得懂。 */
  it('生效区间留空时两端写成 null', () => {
    expect(automationTaskOf(goodDraft(), NOW)?.effectiveRange).toEqual({
      fromDate: null,
      untilDate: null,
    });
    expect(
      automationTaskOf(goodDraft({ fromDate: '2026-03-01', untilDate: '2026-03-31' }), NOW)
        ?.effectiveRange,
    ).toEqual({ fromDate: '2026-03-01', untilDate: '2026-03-31' });
  });

  /*
   * 没选的那几格**不带这个键**，而不是送一个空串：宿主那边空串是"点名了一个不存在的
   * 东西"，与"没点名"是两件事（`submitTurn` 的同一条裁决）。
   */
  it('工作区、模型、专家没选时不带那个键', () => {
    const task = automationTaskOf(goodDraft(), NOW);
    expect(task).not.toBeNull();
    expect(Object.keys(task ?? {}).sort()).toEqual(
      [
        'approvedMode',
        'effectiveRange',
        'enabled',
        'graceSeconds',
        'name',
        'networkRead',
        'prompt',
        'timeZone',
        'trigger',
      ].sort(),
    );
  });

  it('选了就带上', () => {
    const task = automationTaskOf(
      goodDraft({
        workspaceId: 'w1',
        modelProfileId: 'p2',
        summon: { provider: 'expert-package', id: 'researcher' },
      }),
      NOW,
    );
    expect(task?.workspaceId).toBe('w1');
    expect(task?.modelProfileId).toBe('p2');
    expect(task?.summon).toEqual({ provider: 'expert-package', id: 'researcher' });
  });

  it('宽限窗与名称原样落到载荷上', () => {
    const task = automationTaskOf(goodDraft({ graceSeconds: '60' }), NOW);
    expect(task?.graceSeconds).toBe(60);
    expect(task?.name).toBe('每日晨报');
    expect(task?.timeZone).toBe(SHANGHAI);
  });
});

describe('载荷 → 草稿：编辑一条已有任务', () => {
  const NOW = Date.UTC(2026, 2, 1, 0, 0, 0);

  /**
   * **打开再保存一次，交出去的东西必须一字不差。**
   *
   * 少了这条，"编辑"会变成一次静默的数据损失：用户改了名称，而另外七格被一份
   * 转换不全的草稿悄悄改写。
   */
  it('三种触发形态都能原样转一圈回来', () => {
    const drafts: readonly AutomationDraft[] = [
      goodDraft({ calendarUnit: 'weekly', weekday: 2, hour: '7', minute: '45' }),
      goodDraft({ triggerKind: 'interval', intervalEvery: '15', intervalUnit: 'minutes' }),
      goodDraft({ triggerKind: 'once', onceDate: '2026-05-06', hour: '18', minute: '0' }),
      goodDraft({
        workspaceId: 'w1',
        modelProfileId: 'p2',
        summon: { provider: '@fixture/roster', id: 'ops' },
        approvedMode: 'workspace-write',
        graceSeconds: '90',
        fromDate: '2026-03-01',
        untilDate: '2026-03-31',
        enabled: true,
      }),
    ];
    for (const draft of drafts) {
      const task = automationTaskOf(draft, NOW);
      expect(task).not.toBeNull();
      expect(automationTaskOf(automationDraftOf(task!), NOW)).toEqual(task);
    }
  });

  /** 单次那一档转回草稿时要还原成本地时刻，否则用户看到的是一串毫秒数。 */
  it('单次那一档回到草稿时还原成本地日期与时刻', () => {
    const draft = automationDraftOf({
      name: '一次性对账',
      enabled: true,
      prompt: '对账',
      approvedMode: 'read-only',
      networkRead: false,
      timeZone: SHANGHAI,
      graceSeconds: 300,
      effectiveRange: { fromDate: null, untilDate: null },
      trigger: { kind: 'once', atEpochMs: Date.UTC(2026, 4, 6, 10, 0) },
    });
    expect(draft.onceDate).toBe('2026-05-06');
    expect(draft.hour).toBe('18');
    expect(draft.minute).toBe('0');
  });
});
