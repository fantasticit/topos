/**
 * **定时任务的新建 / 编辑页。**
 *
 * 这份用例守三件事，一件都不能少：
 *
 * 1. **存储层 fail-closed 的每一条，在界面上都有当场的反馈**——用户不该按了保存
 *    才知道自己填错了。判据落在"那一格有没有报出问题"上（`data-automation-issue`），
 *    不落在报的是哪几个字（`topos/no-presentation-assertion`）。
 * 2. **`danger-full-access` 不许出现在预批准的选项里**。列出来再报错等于先给一个
 *    承诺再收回；那一档在无人值守时没有人能当场点头，`store.ts` 的解析层已经拒了它。
 * 3. **保存说的是保存，不是"这一条现在会跑了"**。调度主循环已经落地并接在后台服务上
 *    （宿主 `automation/loop.ts`），但**这一条会不会按时执行**取决于此刻后台服务在不在
 *    ——那件事由「定时任务」那一屏顶上那一格说，页脚不另说一套。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  automationIssuesOf,
  emptyAutomationDraft,
  type AutomationDraft,
  type AutomationTaskFields,
} from '@topos/plugin-automation/surface/model/automation-draft.js';
import { AutomationEditor } from '@topos/plugin-automation/surface/ui/AutomationEditor.js';
import { type LaunchpadAsset } from '@/features/skill-catalog/model/launchpad-asset.js';
import type { SummonCard } from '@/features/skill-catalog/model/summon-catalog.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';

afterEach(() => {
  cleanup();
});

const SHANGHAI = 'Asia/Shanghai';
const ZONES = ['Asia/Shanghai', 'Asia/Tokyo', 'UTC'] as const;
const NOW = Date.UTC(2026, 2, 1, 0, 0, 0);

const WORKSPACES: readonly ListedWorkspace[] = [
  { id: 'w1', name: '主工作区' },
  { id: 'w2', name: '对账' },
];

const MODELS: readonly ListedModel[] = [modelOf('p1', '甲端点', 'a'), modelOf('p2', '乙端点', 'b')];

function modelOf(id: string, displayName: string, remoteModelId: string): ListedModel {
  return {
    id,
    channelId: 'c1',
    channelDisplayName: '测试渠道',
    displayName,
    remoteModelId,
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    references: [],
  };
}

const SKILLS: readonly LaunchpadAsset[] = [
  { kind: 'skill', id: 'research', workspaceId: 'w1', summary: '资料检索' },
];

const SUMMONS: readonly SummonCard[] = [
  {
    kind: 'expert',
    id: 'researcher',
    lead: 'researcher',
    members: [],
    skills: [],
    source: 'package',
  },
];

function filledDraft(patch: Partial<AutomationDraft> = {}): AutomationDraft {
  return {
    ...emptyAutomationDraft(SHANGHAI),
    name: '每日晨报',
    prompt: '汇总昨天的构建失败并给出结论。',
    ...patch,
  };
}

/**
 * 受控组件要在用例里真的"受控"：值进、变更事件出，状态由外面这一层拿着。
 * 直接渲染一个死值的话，输入框敲进去的东西一个字都留不下。
 */
function mount(options: {
  readonly initial?: AutomationDraft;
  readonly onSubmit?: (task: AutomationTaskFields) => void | Promise<AutomationTaskFields | null>;
}) {
  const seen: AutomationDraft[] = [];
  const submit = options.onSubmit ?? vi.fn();
  function Harness() {
    const [draft, setDraft] = useState(options.initial ?? filledDraft());
    return (
      <AutomationEditor
        value={draft}
        workspaces={WORKSPACES}
        models={MODELS}
        skills={SKILLS}
        summons={SUMMONS}
        timeZones={ZONES}
        now={() => NOW}
        onConfigureModel={vi.fn()}
        onManageSkills={vi.fn()}
        onChange={(next) => {
          seen.push(next);
          setDraft(next);
        }}
        onSubmit={submit}
      />
    );
  }
  render(<Harness />);
  return {
    seen,
    submit,
    latest: (): AutomationDraft | undefined => seen[seen.length - 1],
  };
}

const pick = (selector: string): HTMLElement =>
  document.querySelector(selector) as unknown as HTMLElement;

const issueFields = (): readonly string[] =>
  [...document.querySelectorAll('[data-automation-issue]')].map(
    (node) => node.getAttribute('data-automation-issue') ?? '',
  );

const type = (selector: string, value: string): void => {
  fireEvent.change(pick(selector), { target: { value } });
};

/**
 * 挑一个日子。
 *
 * 三格日期换成了 antd 的日历控件（`AutomationDate`），它**不是**一个受控文本框：
 * 敲进去的字要等到那一串真的解析成一个日子才会交出去，因此驱动它比 `type` 多两步。
 * `data-*` 钩子落在里面那个 `<input>` 上，选择器因此没变。
 *
 * **它挑不出不存在的日子**，那正是换掉文本框的理由之一；那一档的反馈另有用例，
 * 走的是"一份手工改坏的任务文档被打开"这条真实路径。
 */
const pickDate = (selector: string, value: string): void => {
  const input = pick(selector);
  fireEvent.mouseDown(input);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
};

describe('预批准：一条安全裁决，不是一个选择器', () => {
  /**
   * **`danger-full-access` 不在选项里，而且不是漏了。**
   *
   * 那一档不经沙箱接缝，沿途一个断言都不会响；自动化任务在无人值守时没人能当场点头。
   * 把它列出来再在保存时报错，是先给一个承诺再收回。
   */
  it('只摆得出两档，完全访问不在其中', () => {
    mount({});

    expect(
      [...document.querySelectorAll('[data-automation-mode-option]')].map((node) =>
        node.getAttribute('data-automation-mode-option'),
      ),
    ).toEqual(['read-only', 'workspace-write']);
  });

  /** 每一档都要说清"它允许这条任务在无人看管时做什么"，光有一个档位名等于没说。 */
  it('每一档都带着一句说明', () => {
    mount({});

    const details = [...document.querySelectorAll('[data-automation-mode-detail]')];
    expect(details.length).toBe(2);
    for (const node of details) {
      expect((node.textContent ?? '').length).toBeGreaterThan(0);
    }
  });

  it('选另一档会把它交出去', async () => {
    const user = userEvent.setup();
    const view = mount({});

    await user.click(pick('[data-automation-mode-option="workspace-write"] input'));

    expect(view.latest()?.approvedMode).toBe('workspace-write');
  });

  /**
   * 一份手工改过的任务文档可能带着 `danger-full-access`。**打开它要当场看见问题**，
   * 而不是在保存时才从宿主那边弹回来一条错。
   */
  it('文档里带着完全访问时当场报出来', () => {
    mount({ initial: filledDraft({ approvedMode: 'danger-full-access' }) });

    expect(issueFields()).toContain('approvedMode');
  });
});

describe('校验是即时的：存储层拒的每一条，这里都当场说', () => {
  it('名称清空当场报出来', () => {
    mount({});
    expect(issueFields()).toEqual([]);

    type('[data-automation-name]', '   ');

    expect(issueFields()).toEqual(['name']);
  });

  /**
   * 提示词那一格不是文本框（`MentionTextArea`：技能以 `@skill{id}` 写进正文，纯文本框
   * 画不出芯片），因此清空它走的是全选再删，不是 `fireEvent.change`。
   */
  it('提示词清空当场报出来', async () => {
    const user = userEvent.setup();
    mount({});
    expect(issueFields()).toEqual([]);

    await user.click(pick('[data-automation-prompt]'));
    await user.keyboard('{Control>}a{/Control}{Backspace}');

    await waitFor(() => {
      expect(issueFields()).toEqual(['prompt']);
    });
  });

  it('时刻越界当场报出来', () => {
    mount({});

    type('[data-automation-hour]', '24');
    expect(issueFields()).toEqual(['hour']);

    type('[data-automation-hour]', '9');
    type('[data-automation-minute]', '60');
    expect(issueFields()).toEqual(['minute']);
  });

  it('每月的日期越界当场报出来', async () => {
    const user = userEvent.setup();
    mount({});

    await user.click(pick('[data-automation-cadence="monthly"]'));
    type('[data-automation-day-of-month]', '32');

    expect(issueFields()).toEqual(['dayOfMonth']);
  });

  it('间隔不是正整数时当场报出来', async () => {
    const user = userEvent.setup();
    mount({});

    await user.click(pick('[data-automation-trigger-tab="interval"]'));
    type('[data-automation-interval-every]', '0');

    expect(issueFields()).toEqual(['intervalEvery']);
  });

  it('宽限窗越界当场报出来', () => {
    mount({});

    type('[data-automation-grace]', '86401');

    expect(issueFields()).toEqual(['graceSeconds']);
  });

  it('生效区间起点晚于终点时当场报出来', () => {
    mount({});

    // 「始终生效」是缺省，两格日期要先把那个开关拨开才出现。
    fireEvent.click(pick('[data-automation-range-switch]'));
    pickDate('[data-automation-from]', '2026-03-02');
    pickDate('[data-automation-until]', '2026-03-01');

    expect(issueFields()).toEqual(['effectiveRange']);
  });

  /**
   * **不存在的日期只可能来自一份手工改过的任务文档**——日历控件挑不出 2 月 30 日，
   * 那正是换掉文本框的理由之一。因此这一条走的是它真实的入口：打开那份文档。
   *
   * 这一格此时在屏幕上是空的（日历显示不出一个不存在的日子），所以那条反馈是用户
   * 唯一的线索，且它必须挡着保存——放行就是把用户没碰过的一格悄悄改写。
   */
  it('打开一份日期被改坏的任务文档时，那一格当场报出来且拦住保存', () => {
    mount({ initial: filledDraft({ fromDate: '2026-02-30' }) });

    expect(issueFields()).toEqual(['fromDate']);
    expect((pick('[data-automation-save]') as HTMLButtonElement).disabled).toBe(true);
  });

  /** 时区拼错会让任务在错误的钟点上跑，而沿途没有任何一处会报错——这里必须说。 */
  it('时区认不出来时当场报出来', () => {
    mount({ initial: filledDraft({ timeZone: 'Asia/Shangzhou' }) });

    expect(issueFields()).toContain('timeZone');
  });

  /**
   * **一张刚打开的空表不先红着脸骂人。**
   *
   * 此前新建一条任务，名称与提示词两格在用户敲下第一个字之前就各挂着一条红字——那不是
   * 校验，是噪音：它在用户还没走到那一格时就已经出现，于是他学会了无视红字，而真正该
   * 看的那一条也一起被无视掉。压住的**只有"必填留空"这一类**；越界、认不出、被改坏的
   * 那几类照旧当场报（同一个 describe 里其余几条用例守着）。
   *
   * 保存仍然拦着：判据是真实的那份问题清单，不是屏幕上现在显示了几条。
   */
  it('空表不先报必填，碰过那一格之后才报，而保存始终拦着', async () => {
    const user = userEvent.setup();
    mount({ initial: emptyAutomationDraft(SHANGHAI) });

    expect(issueFields()).toEqual([]);
    expect((pick('[data-automation-save]') as HTMLButtonElement).disabled).toBe(true);

    await user.click(pick('[data-automation-name]'));
    await user.keyboard('晨报');
    await user.keyboard('{Control>}a{/Control}{Backspace}');

    await waitFor(() => {
      expect(issueFields()).toEqual(['name']);
    });
  });

  /**
   * 生效区间那个开关关掉时**把两端清空**——那正是"不设区间"的意思。留着旧值的话，
   * 屏幕上写着「始终生效」，而落盘那份文档里躺着一段区间。
   */
  it('关掉生效区间开关会清掉两端的日期', () => {
    const view = mount({
      initial: filledDraft({ fromDate: '2026-03-01', untilDate: '2026-03-09' }),
    });

    fireEvent.click(pick('[data-automation-range-switch]'));

    expect(view.latest()?.fromDate).toBe('');
    expect(view.latest()?.untilDate).toBe('');
    expect(document.querySelector('[data-automation-from]')).toBeNull();
  });

  /** 挑得出毛病就不交出去：让宿主替界面做输入校验，用户看到的是一条来自远处的错。 */
  it('还有毛病时保存交不出任何东西', () => {
    const view = mount({});

    type('[data-automation-name]', '');
    fireEvent.click(pick('[data-automation-save]'));

    expect(view.submit).not.toHaveBeenCalled();
  });
});

describe('时区不是可有可无的一栏', () => {
  /**
   * "每天 09:00" 必须说得出是哪个时区的 09:00。存储层的 `defaultTimeZone` 只是兜底，
   * 一条本该在东八区九点跑的任务落到另一台机器上会在别的钟点跑，而三处都看不出不对。
   */
  it('页面上有一格改得了时区', () => {
    mount({});

    expect(document.querySelector('[data-automation-timezone]')).not.toBeNull();
  });

  it('挑一个时区会把它交出去', async () => {
    const user = userEvent.setup();
    const view = mount({});

    await user.click(pick('[data-automation-timezone] [role="combobox"]'));
    await user.click(
      [...document.querySelectorAll('.ant-select-item-option')].find(
        (node) => node.textContent === 'Asia/Tokyo',
      ) as Element,
    );

    expect(view.latest()?.timeZone).toBe('Asia/Tokyo');
  });

  /** 时区随任务走，因此它交出去的载荷里必须有这一格。 */
  it('时区落在交出去的载荷上', () => {
    const submit = vi.fn();
    mount({ initial: filledDraft({ timeZone: 'UTC' }), onSubmit: submit });

    fireEvent.click(pick('[data-automation-save]'));

    expect(submit.mock.calls[0]?.[0]).toMatchObject({ timeZone: 'UTC' });
  });
});

describe('执行频率：三种形态，形状取自 AutomationTrigger', () => {
  it('缺省交出的是周期那一档', () => {
    const submit = vi.fn();
    mount({ initial: filledDraft({ hour: '9', minute: '30' }), onSubmit: submit });

    fireEvent.click(pick('[data-automation-save]'));

    expect(submit.mock.calls[0]?.[0]).toMatchObject({
      trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 30 } },
    });
  });

  it('每周那一档带上星期几', async () => {
    const user = userEvent.setup();
    const submit = vi.fn();
    mount({ onSubmit: submit });

    await user.click(pick('[data-automation-cadence="weekly"]'));
    await user.click(pick('[data-automation-weekday="5"]'));
    fireEvent.click(pick('[data-automation-save]'));

    expect(submit.mock.calls[0]?.[0]).toMatchObject({
      trigger: { cadence: { unit: 'weekly', weekday: 5 } },
    });
  });

  /**
   * **相位锚点用户不填，由界面在保存时定**：取严格晚于此刻的那一格网格点。
   * 理由与验收都写在 `automation-draft.ts` 上，这里只钉住界面确实定了它。
   */
  it('按间隔那一档由界面补上相位锚点', async () => {
    const user = userEvent.setup();
    const submit = vi.fn();
    mount({ onSubmit: submit });

    await user.click(pick('[data-automation-trigger-tab="interval"]'));
    type('[data-automation-interval-every]', '15');
    await user.click(pick('[data-automation-interval-unit="minutes"]'));
    fireEvent.click(pick('[data-automation-save]'));

    expect(submit.mock.calls[0]?.[0]).toMatchObject({
      trigger: {
        kind: 'interval',
        every: 15,
        unit: 'minutes',
        anchorEpochMs: NOW + 15 * 60_000,
      },
    });
  });

  it('单次那一档按任务的时区把本地时刻换算成绝对时刻', async () => {
    const user = userEvent.setup();
    const submit = vi.fn();
    mount({ onSubmit: submit });

    await user.click(pick('[data-automation-trigger-tab="once"]'));
    pickDate('[data-automation-once-date]', '2026-03-01');
    type('[data-automation-hour]', '9');
    type('[data-automation-minute]', '30');
    fireEvent.click(pick('[data-automation-save]'));

    expect(submit.mock.calls[0]?.[0]).toMatchObject({
      trigger: { kind: 'once', atEpochMs: Date.UTC(2026, 2, 1, 1, 30) },
    });
  });

  /**
   * 三个页签共用一份草稿。**藏起来那一档里的值不许挡着保存**——否则用户看到的是
   * 一条自己根本没在编辑的字段拦住了出口，而那一格在屏幕上根本不在。
   */
  it('切走之后，藏起来那一档里的非法值不再拦着', async () => {
    const user = userEvent.setup();
    const view = mount({});

    type('[data-automation-hour]', '99');
    expect(issueFields()).toEqual(['hour']);

    await user.click(pick('[data-automation-trigger-tab="interval"]'));

    expect(issueFields()).toEqual([]);
    fireEvent.click(pick('[data-automation-save]'));
    expect(view.submit).toHaveBeenCalledTimes(1);
  });
});

describe('工作区、模型、技能、专家', () => {
  it('挑一个工作区会把它交出去', async () => {
    const user = userEvent.setup();
    const view = mount({});

    await user.click(pick('[data-automation-workspace] [role="combobox"]'));
    await user.click(
      [...document.querySelectorAll('.ant-select-item-option')].find(
        (node) => node.textContent === '对账',
      ) as Element,
    );

    expect(view.latest()?.workspaceId).toBe('w2');
  });

  it('挑一个模型会把它交出去', async () => {
    const user = userEvent.setup();
    const view = mount({});

    await user.click(pick('[data-automation-model] [data-composer-model]'));
    await user.click(pick('[data-model-option="p2"]'));

    expect(view.latest()?.modelProfileId).toBe('p2');
  });

  /**
   * **技能落在提示词里**，走的是既有那套 mention 文法（`@skill{id}`）——它是提交给
   * 模型的同一串文本，因此不需要任务文档上多一个字段。
   */
  it('挑一个技能会按 mention 文法写进提示词', async () => {
    const user = userEvent.setup();
    const view = mount({ initial: filledDraft({ prompt: '汇总。' }) });

    await user.click(pick('[data-automation-skills]'));
    await user.click(pick('[data-asset-id="research"]'));

    expect(view.latest()?.prompt).toBe('汇总。 @skill{research}');
  });

  /**
   * **召唤不是一段文本**：带不带那位专家决定这一轮装不装他的正文、进不进他那几份技能，
   * 两样都在 `createAgent` 那一刻定死。所以它是一格独立的值。
   */
  it('召唤一位专家会把引用交出去', async () => {
    const user = userEvent.setup();
    const view = mount({});

    await user.click(pick('[data-automation-summon]'));
    await user.click(pick('[data-summon-id="researcher"]'));

    expect(view.latest()?.summon).toEqual({ kind: 'expert', id: 'researcher' });
  });
});

describe('保存', () => {
  it('填好之后保存把整份载荷交出去', () => {
    const submit = vi.fn();
    mount({
      initial: filledDraft({ workspaceId: 'w1', graceSeconds: '60', approvedMode: 'read-only' }),
      onSubmit: submit,
    });

    fireEvent.click(pick('[data-automation-save]'));

    expect(submit.mock.calls[0]?.[0]).toMatchObject({
      name: '每日晨报',
      workspaceId: 'w1',
      prompt: '汇总昨天的构建失败并给出结论。',
      approvedMode: 'read-only',
      graceSeconds: 60,
      effectiveRange: { fromDate: null, untilDate: null },
    });
  });

  /**
   * **保存之后这条任务今天不会跑**：daemon 与宿主生命周期那一半（design §1/§2）
   * 还没有。这一格摆的是那句实话，说的是"保存只记录了配置"。
   *
   * 判据落在结构上（那一段在不在），不落在它写的是哪几个字。
   */
  it('保存这件事旁边摆着一句它到底做了什么', () => {
    mount({});

    const notice = document.querySelector('[data-automation-run-notice]');
    expect(notice).not.toBeNull();
    expect((notice?.textContent ?? '').length).toBeGreaterThan(0);
  });

  /** 交出去的东西不带标识：文件名就是标识，正文里再写一份就有了两个真相来源。 */
  it('交出去的载荷里没有任务标识', () => {
    const submit = vi.fn();
    mount({ onSubmit: submit });

    fireEvent.click(pick('[data-automation-save]'));

    expect(Object.keys(submit.mock.calls[0]?.[0] ?? {})).not.toContain('taskId');
  });

  /**
   * **落盘那一份才是真相。**
   *
   * `automation.save` 的回执是存储层写下去的那一份：它补齐了缺省、把时区落回盘上。
   * 界面继续拿本地那份的话，屏幕与文件从这一刻起就不是同一份东西，而分歧要等到
   * 用户下次打开才现形——那时他看到的是一个"凭空多出来的"时区。
   */
  it('保存之后用落盘那一份刷新表单', async () => {
    const persisted: AutomationTaskFields = {
      name: '每日晨报',
      enabled: false,
      prompt: '汇总昨天的构建失败并给出结论。',
      approvedMode: 'read-only',
      timeZone: 'UTC',
      graceSeconds: 300,
      effectiveRange: { fromDate: null, untilDate: null },
      trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
    };
    const view = mount({
      initial: filledDraft({ graceSeconds: '60' }),
      onSubmit: () => Promise.resolve(persisted),
    });

    fireEvent.click(pick('[data-automation-save]'));

    await waitFor(() => {
      expect(view.latest()?.graceSeconds).toBe('300');
    });
    expect(view.latest()?.timeZone).toBe('UTC');
  });

  /**
   * 保存被拒时（存储层的 fail-closed 解析拒了它）**草稿原样留着**：用户改一格就能重试。
   * 拒绝的理由在调用方那一层，编辑页不替它编一条。
   */
  it('保存被拒时表单不动', async () => {
    const view = mount({
      onSubmit: () => Promise.reject(new Error('存储层拒了它')),
    });

    fireEvent.click(pick('[data-automation-save]'));
    await Promise.resolve();

    expect(view.seen).toEqual([]);
  });

  /** 打开一条已启用的任务、只改了别的格子，保存时不许把它悄悄关掉。 */
  it('已启用的任务保存之后仍然是启用的', () => {
    const submit = vi.fn();
    mount({ initial: filledDraft({ enabled: true }), onSubmit: submit });

    fireEvent.click(pick('[data-automation-save]'));

    expect(submit.mock.calls[0]?.[0]).toMatchObject({ enabled: true });
  });
});

/**
 * **启用这一格。**
 *
 * 存储层那侧「缺 `enabled` 视为未启用」是对的——一份没写明要启用的文档不该自己在
 * 无人值守时跑起来。但那条裁决的代价全落在这一页上：**这一格不摆出来，新建出来的
 * 每一条任务就恒为停用，而用户没有任何办法把它打开。** 今天看不出来（后台服务恒
 * `unavailable`，任务本来就不会跑），daemon 一接上就是一屏"我建的任务全都不动"，
 * 而没有任何一处说得出为什么。
 */
describe('启用这一格：摆得出来，也交得出去', () => {
  it('开关照着草稿此刻那一格，不是自己记一份', () => {
    mount({ initial: filledDraft({ enabled: true }) });
    expect(pick('[data-automation-enabled-switch]').getAttribute('aria-checked')).toBe('true');

    cleanup();
    mount({ initial: filledDraft({ enabled: false }) });
    expect(pick('[data-automation-enabled-switch]').getAttribute('aria-checked')).toBe('false');
  });

  it('拨动它，草稿那一格跟着变', () => {
    const view = mount({ initial: filledDraft({ enabled: false }) });

    fireEvent.click(pick('[data-automation-enabled-switch]'));

    expect(view.latest()?.enabled).toBe(true);
  });

  /**
   * **这一条守的是"开关的值真的进了载荷"**，不是"开关画出来了"。
   *
   * 一个画得出来、拨得动、而值不往载荷里带的开关，比没有这一格更糟：用户拨开了它、
   * 保存了、屏幕上一句抱怨都没有，而盘上那份仍然是停用的。
   */
  it('拨开之后保存，交出去的载荷带着启用', () => {
    const submit = vi.fn();
    mount({ initial: filledDraft({ enabled: false }), onSubmit: submit });

    fireEvent.click(pick('[data-automation-enabled-switch]'));
    fireEvent.click(pick('[data-automation-save]'));

    expect(submit.mock.calls[0]?.[0]).toMatchObject({ enabled: true });
  });

  it('拨回停用再保存，交出去的同样是停用', () => {
    const submit = vi.fn();
    mount({ initial: filledDraft({ enabled: true }), onSubmit: submit });

    fireEvent.click(pick('[data-automation-enabled-switch]'));
    fireEvent.click(pick('[data-automation-save]'));

    expect(submit.mock.calls[0]?.[0]).toMatchObject({ enabled: false });
  });

  /**
   * **这一格不许暗示"打开它就会开始跑"。** 今天没有任何东西会执行这些任务；会不会跑
   * 由「定时任务」那一屏顶上那一格（`AutomationServiceNotice`）统一说，这里不另说一套。
   *
   * 措辞不断（`topos/no-presentation-assertion`），但这几个词一个都不许出现——判据
   * 落在"有没有一句假话"，不落在那句话怎么写。
   */
  it('那一格旁边没有一句"它这就要跑起来了"', () => {
    mount({ initial: filledDraft({ enabled: true }) });

    const said = pick('[data-automation-field="enabled"]').textContent ?? '';

    expect(
      ['将运行', '已启动', '已生效', '开始运行', '立即执行'].filter((one) => said.includes(one)),
    ).toEqual([]);
  });
});

describe('界面上没有的两样', () => {
  /**
   * **连接器**：本仓没有这个概念，后端零命中。摆一栏空下拉是承诺一件不存在的事。
   * 这一条守的是结构而不是措辞——它断言的是"没有这么一格控件"。
   */
  it('没有连接器那一栏', () => {
    mount({});

    expect(document.querySelector('[data-automation-connector]')).toBeNull();
  });

  /** 用例与实现读的是同一份校验，因此这两层不会各自漂开。 */
  it('界面报出来的问题与纯逻辑那一层逐条一致', () => {
    const draft = filledDraft({ hour: '24', graceSeconds: '-1' });
    mount({ initial: draft });

    expect(issueFields()).toEqual(automationIssuesOf(draft).map((issue) => issue.field));
  });
});
