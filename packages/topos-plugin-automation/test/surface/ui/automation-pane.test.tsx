// @vitest-environment jsdom
/**
 * 「定时任务」这一屏。
 *
 * 这一屏唯一不能出错的事，不是把任务列得好看，而是**不许假装任务会跑**。
 * 调度主循环已经落地（宿主 `automation/loop.ts`，由 `main.ts` 拉起），因此"存得进去、
 * 却永远不响"这个前提已经不成立；但后台服务没起来时任务照样一条都不执行，而那时
 * 一屏"任务已保存"仍然是本轮最容易造出的谎言。因此：
 *
 *  1. 后台服务不在（或说不上来）时，屏幕上**必须有那一格**，而且它的判据是宿主报的
 *     那一档（`automation.list` 回执里的 `scheduler.state`），不是界面自己猜的。
 *  2. **空态与失败必须分得开**：读不出来时摆「还没有定时任务」，等于把一次故障画成
 *     一片正常的空白，而用户的下一步完全不同。
 *  3. **模板只能是可审阅的编辑起点**：不同领域的模板可以预填草稿，但不能跳过编辑
 *     与确认直接保存或启用，草稿必须交回同一条编辑链路。
 *
 * 断言一律落在 `data-*` 与回调上，不断措辞（`topos/no-presentation-assertion`）。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { emptyAutomation, type AutomationPort } from '@/surface/model/automation-view.js';
import { AutomationPane } from '@/surface/ui/AutomationPane.js';

afterEach(cleanup);

const SEP1_0900Z = Date.UTC(2026, 8, 1, 9, 0);

const DAILY = {
  taskId: 'daily-report',
  name: '每日晨报',
  enabled: true,
  timeZone: 'Asia/Shanghai',
  approvedMode: 'workspace-write',
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
  nextRun: { state: 'scheduled', atEpochMs: SEP1_0900Z },
  workspaceId: 'ws-1',
} as const;

const SKIPPED = {
  taskId: 'daily-report',
  taskName: '每日晨报',
  windowKey: 'daily-report@1788224400000',
  at: SEP1_0900Z,
  status: 'skipped',
  detail: '后台服务当时未运行，本次触发已跳过。',
} as const;

function port(patch: Partial<AutomationPort> = {}): AutomationPort {
  return { ...emptyAutomation(), ...patch };
}

function running(patch: Partial<AutomationPort> = {}): AutomationPort {
  return port({ service: { state: 'running', detail: '后台服务运行正常。' }, ...patch });
}

describe('我的任务、模板与运行记录', () => {
  it('已启用任务提供手动运行；停用或后台不可用时不能提交', async () => {
    const onRunNow = vi.fn();
    const view = render(<AutomationPane automation={running({ tasks: [DAILY], onRunNow })} />);
    const button = view.container.querySelector(
      '[data-automation-run="daily-report"]',
    ) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    await userEvent.click(button);
    expect(onRunNow).toHaveBeenCalledWith('daily-report');

    view.rerender(
      <AutomationPane automation={running({ tasks: [{ ...DAILY, enabled: false }], onRunNow })} />,
    );
    expect(
      (view.container.querySelector('[data-automation-run]') as HTMLButtonElement).disabled,
    ).toBe(true);
    view.rerender(<AutomationPane automation={port({ tasks: [DAILY], onRunNow })} />);
    expect(
      (view.container.querySelector('[data-automation-run]') as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('三个页签按创建路径优先、审计记录最后排列', () => {
    const view = render(<AutomationPane automation={running()} />);

    const tabs = [...view.container.querySelectorAll('[data-tab]')].map((one) =>
      one.getAttribute('data-tab'),
    );

    expect(tabs).toEqual(['automation-tasks', 'automation-templates', 'automation-runs']);
  });

  it('手动添加与聊天创建是两条独立入口', async () => {
    const user = userEvent.setup();
    const onNew = vi.fn();
    const onChatCreate = vi.fn();
    const view = render(
      <AutomationPane automation={running({ onNew })} editor={{ onChatCreate } as never} />,
    );

    await user.click(view.container.querySelector('[data-automation-new]') as Element);
    await user.click(view.container.querySelector('[data-automation-chat-create]') as Element);

    expect(onNew).toHaveBeenCalledWith();
    expect(onChatCreate).toHaveBeenCalledWith();
  });

  it('从模板开始会把模板草稿交给同一条手动编辑链路', async () => {
    const user = userEvent.setup();
    const onNew = vi.fn();
    const view = render(<AutomationPane automation={running({ onNew })} />);

    await user.click(view.container.querySelector('[data-tab="automation-templates"]') as Element);
    await user.click(
      view.container.querySelector('[data-automation-template="daily-brief"]') as Element,
    );

    expect(onNew).toHaveBeenCalledWith(
      expect.objectContaining({ name: expect.any(String), prompt: expect.any(String) }),
    );
  });

  it('模板提供四类轻量导航与足够多的可用起稿', async () => {
    const user = userEvent.setup();
    const view = render(<AutomationPane automation={running({ onNew: vi.fn() })} />);

    await user.click(view.container.querySelector('[data-tab="automation-templates"]') as Element);

    expect(view.container.querySelectorAll('[data-automation-template-category]')).toHaveLength(4);
    expect(view.container.querySelectorAll('[data-automation-template]')).toHaveLength(5);
    expect(
      view.container
        .querySelector('[data-automation-template-category="热门推荐"]')
        ?.getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('这一屏挂在自己的路由视图上，认得出来', () => {
    const view = render(<AutomationPane automation={running()} />);

    expect(view.container.querySelector('[data-view="automation"]')).not.toBeNull();
  });
});

describe('详情抽屉与桌面窗口控件', () => {
  it('打开详情时屏蔽窗口控件，关闭后立即恢复', async () => {
    const user = userEvent.setup();
    const view = render(
      <AutomationPane automation={running({ tasks: [DAILY], runs: [SKIPPED] })} />,
    );

    await user.click(view.container.querySelector('[data-automation-details="daily-report"]')!);
    await waitFor(() => {
      expect(document.documentElement.dataset.windowControlsOccluded).toBe('automation-details');
    });

    await user.click(document.querySelector('.ant-drawer-close')!);
    await waitFor(() => {
      expect(document.documentElement.dataset.windowControlsOccluded).toBeUndefined();
    });
  });
});

describe('后台服务在不在：说出来，不假装', () => {
  /**
   * **四档里只有 `running` 不出声**。其余三档（没有、停了、答不上来）在用户那边都是
   * 同一个结果：任务不会到点执行。少说任何一档，界面就有一条路径画得出"任务已保存"
   * 而不说它不会跑。
   */
  it('没有后台服务 / 停了 / 答不上来，三档都摆出那一格', () => {
    for (const state of ['unavailable', 'stopped', 'unhealthy'] as const) {
      cleanup();
      const view = render(
        <AutomationPane automation={port({ service: { state, detail: '宿主写的那句话。' } })} />,
      );

      expect(
        view.container
          .querySelector('[data-automation-service]')
          ?.getAttribute('data-automation-service'),
      ).toBe(state);
    }
  });

  /**
   * **`unknown` 是缺省，因此它尤其要出声。** 一份还没问出结果的状态如果闷着不说，
   * 用户看到的就是一屏干干净净的定时任务界面，而没有任何一处告诉他它不会跑。
   */
  it('还没问出结果时同样出声，不闷着', () => {
    const view = render(<AutomationPane automation={emptyAutomation()} />);

    expect(
      view.container
        .querySelector('[data-automation-service]')
        ?.getAttribute('data-automation-service'),
    ).toBe('unknown');
  });

  it('后台服务真在跑时不再念这一段——常态不该占一格', () => {
    const view = render(<AutomationPane automation={running()} />);

    expect(view.container.querySelector('[data-automation-service]')).toBeNull();
  });

  /**
   * **那一格里要有宿主写的那句话。**
   *
   * 宿主每一档都带一句「可以直接摆给用户看的说明」（`automation-rpc` 那侧用例守着），
   * 而只有它分得清"当前版本没有"与"装了但停了"——那是两条不同的下一步。界面另写一份
   * 的后果是同一件事在两个地方说两种话，且分叉时没有任何一处会报错。
   */
  it('宿主给的那句说明原样摆出来，界面不另编一句盖掉它', () => {
    const detail = '当前版本尚未提供后台服务，定时任务可以创建和保存，但不会自动执行。';
    const view = render(
      <AutomationPane automation={port({ service: { state: 'unavailable', detail } })} />,
    );

    expect(view.container.querySelector('[data-automation-service-detail]')?.textContent).toBe(
      detail,
    );
  });

  /** 宿主一个字都没给时，屏幕上**不能是一片空白**——空白等于默认它在跑。 */
  it('宿主没给说明时界面自己补上一句，不留空', () => {
    const view = render(<AutomationPane automation={emptyAutomation()} />);

    expect(
      (view.container.querySelector('[data-automation-service-detail]')?.textContent ?? '').length >
        0,
    ).toBe(true);
  });
});

describe('空态：一句说清下一步的话 + 新建入口', () => {
  it('一条都没有时摆的是空态，不是一张光秃秃的空列表', () => {
    const view = render(<AutomationPane automation={running()} />);

    expect(view.container.querySelector('[data-automation-empty="tasks"]')).not.toBeNull();
  });

  it('空态里的快速模板也进入可编辑草稿，不直接保存', async () => {
    const user = userEvent.setup();
    const onNew = vi.fn();
    const view = render(<AutomationPane automation={running({ onNew })} />);

    await user.click(
      view.container.querySelector('[data-automation-template-quick="daily-brief"]') as Element,
    );

    expect(onNew).toHaveBeenCalledWith(expect.objectContaining({ name: expect.any(String) }));
  });

  /**
   * **建不出来时那颗按钮置灰，不是消失。**
   *
   * 空态那句话以「新建一条定时任务……」收尾，而 `rules/user-facing-copy.md` 要求指路
   * 必须指到界面上真实存在的位置——按钮整个不摆，那句话就成了指向虚空的指路。
   * 置灰的按钮不是"点了必然失败"：它当场说得出为什么点不了。
   */
  it('没有新建能力时那颗按钮在，但是停用的', () => {
    const view = render(<AutomationPane automation={running()} />);
    const button = view.container.querySelector('[data-automation-new]');

    expect(button?.hasAttribute('disabled')).toBe(true);
  });

  it('有任务时空态让位给列表', () => {
    const view = render(<AutomationPane automation={running({ tasks: [DAILY] })} />);

    expect(view.container.querySelector('[data-automation-empty="tasks"]')).toBeNull();
    expect(view.container.querySelector('[data-automation-task="daily-report"]')).not.toBeNull();
  });
});

describe('任务列表：说得出这一条什么时候跑、跑在哪', () => {
  it('每一条带着它的开关状态与下一次的那一档', () => {
    const view = render(
      <AutomationPane
        automation={running({
          tasks: [
            DAILY,
            { ...DAILY, taskId: 'off', enabled: false, nextRun: { state: 'disabled' } },
          ],
        })}
      />,
    );

    const rows = [...view.container.querySelectorAll('[data-automation-task]')].map((one) => [
      one.getAttribute('data-automation-task'),
      one.getAttribute('data-automation-enabled'),
      one.getAttribute('data-automation-next'),
    ]);

    expect(rows).toEqual([
      ['daily-report', 'true', 'scheduled'],
      ['off', 'false', 'disabled'],
    ]);
  });
});

/**
 * **列表上就能启用 / 停用，不必进编辑页。**
 *
 * 「把这一条先停一阵」是这一屏上最高频的一件事，而它与"改这条任务的配置"不是同一件事
 * ——为它走一趟编辑页，用户每次都得在一屏可改的字段中间穿过去，而那一趟里任何一次
 * 手滑都会落盘。
 */
describe('列表上直接启用 / 停用', () => {
  const OFF = { ...DAILY, taskId: 'off', enabled: false, nextRun: { state: 'disabled' } } as const;

  it('每张卡片上都有那个开关，且它照着这一条此刻的状态', () => {
    const view = render(
      <AutomationPane automation={running({ onSetEnabled: vi.fn(), tasks: [DAILY, OFF] })} />,
    );

    const toggles = [...view.container.querySelectorAll('[data-automation-toggle]')].map((one) => [
      one.getAttribute('data-automation-toggle'),
      one.getAttribute('aria-checked'),
    ]);

    expect(toggles).toEqual([
      ['daily-report', 'true'],
      ['off', 'false'],
    ]);
  });

  it('点它就是把这一条切到另一档，标识与目标状态一起交出去', async () => {
    const user = userEvent.setup();
    const onSetEnabled = vi.fn();
    const view = render(<AutomationPane automation={running({ onSetEnabled, tasks: [DAILY] })} />);

    await user.click(
      view.container.querySelector('[data-automation-toggle="daily-report"]') as Element,
    );

    expect(onSetEnabled.mock.calls).toEqual([['daily-report', false]]);
  });

  it('停用的那一条点一下是打开它', async () => {
    const user = userEvent.setup();
    const onSetEnabled = vi.fn();
    const view = render(<AutomationPane automation={running({ onSetEnabled, tasks: [OFF] })} />);

    await user.click(view.container.querySelector('[data-automation-toggle="off"]') as Element);

    expect(onSetEnabled.mock.calls).toEqual([['off', true]]);
  });

  /** 与这一屏其余入口同一条规矩：**没这个口子时置灰**，当场说得出为什么点不了。 */
  it('没给这个口子时开关在，但是停用的', () => {
    const view = render(<AutomationPane automation={running({ tasks: [DAILY] })} />);

    expect(
      view.container
        .querySelector('[data-automation-toggle="daily-report"]')
        ?.hasAttribute('disabled'),
    ).toBe(true);
  });

  /**
   * **停用的那一条在列表上必须认得出来。**
   *
   * 「下一次」那一格用的是**宿主给的那一档**（`nextRun.state === 'disabled'`），界面不
   * 另算一份：算出来的那一份与宿主的判断分叉时，两处都不会报错，而屏幕上会出现一条
   * "已停用、下一次 09:00"的任务。
   */
  it('停用的那一条认得出来，且"下一次"那一格用的是宿主给的那一档', () => {
    const view = render(
      <AutomationPane automation={running({ onSetEnabled: vi.fn(), tasks: [OFF] })} />,
    );
    const card = view.container.querySelector('[data-automation-task="off"]');

    expect([
      card?.getAttribute('data-automation-enabled'),
      card?.getAttribute('data-automation-next'),
      card?.querySelector('[data-automation-toggle]')?.getAttribute('aria-checked'),
    ]).toEqual(['false', 'disabled', 'false']);
  });
});

describe('运行记录', () => {
  it('一条都没有时摆空态，而不是让页签点进去是一片白', async () => {
    const user = userEvent.setup();
    const view = render(<AutomationPane automation={running()} />);

    await user.click(view.container.querySelector('[data-tab="automation-runs"]') as Element);

    expect(view.container.querySelector('[data-automation-empty="runs"]')).not.toBeNull();
  });

  /** **「跳过」不是失败**，它是一条必须留痕的结局；两者在屏幕上得分得开。 */
  it('每条记录带着它的结局与它属于哪条任务', async () => {
    const user = userEvent.setup();
    const view = render(<AutomationPane automation={running({ runs: [SKIPPED] })} />);

    await user.click(view.container.querySelector('[data-tab="automation-runs"]') as Element);
    const row = view.container.querySelector('[data-automation-run]');

    expect([
      row?.getAttribute('data-automation-run-status'),
      row?.getAttribute('data-automation-run-task'),
    ]).toEqual(['skipped', 'daily-report']);
  });
});

describe('读不出来是一种处境，不是一片空白', () => {
  it('取数失败时摆的是失败，不是"还没有定时任务"', () => {
    const view = render(<AutomationPane automation={port({ error: '后台服务未响应。' })} />);

    expect(view.container.querySelector('[data-automation-error]')).not.toBeNull();
    expect(view.container.querySelector('[data-automation-empty="tasks"]')).toBeNull();
  });

  it('失败那句话带着宿主给的原因，不吞', () => {
    const view = render(<AutomationPane automation={port({ error: '任务文档解析失败。' })} />);

    expect(view.container.querySelector('[data-automation-error]')?.textContent).toContain(
      '任务文档解析失败。',
    );
  });

  /**
   * **「允许锁屏运行」摆在我的任务页顶上，而且真的接到那个偏好上。**
   *
   * 它与设置 → 通用 → 后台运行里那一行是同一个开关：定时任务在计划时刻到点时执行，
   * 而设备睡着了就没有那一刻——用户在设置里读到那条时想不到它与这些任务有关系。
   */
  it('给了这一格就摆出来，拨动把新值交出去', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn(async () => undefined);
    const view = render(
      <AutomationPane automation={running()} keepAwake={{ enabled: false, onChange }} />,
    );

    const toggle = view.container.querySelector('[data-automation-keep-awake]') as Element;
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    await user.click(toggle);

    expect(onChange.mock.calls).toEqual([[true]]);
  });

  /** 改不了的时候仍然说得出「现在是开是关」——拨不动，但不是一片空白。 */
  it('没有写入口时这一格只读，整条仍然摆着', () => {
    const view = render(<AutomationPane automation={running()} keepAwake={{ enabled: true }} />);

    const toggle = view.container.querySelector('[data-automation-keep-awake]') as Element;
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(toggle.hasAttribute('disabled')).toBe(true);
  });

  /**
   * **拿不到这一格就整条不摆。** 命令行与还没接上宿主的装配都落在那一档；摆一条
   * 说着"可以阻止休眠"、实际什么都改不了的提示，是承诺一件做不到的事。
   */
  it('压根没给这一格时，那一条不出现', () => {
    const view = render(<AutomationPane automation={running()} />);

    expect(view.container.querySelector('[data-automation-keep-awake-row]')).toBeNull();
  });

  it('给了重取的口子就摆一个，点它重取', async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    const view = render(<AutomationPane automation={running({ onRefresh })} />);

    await user.click(view.container.querySelector('[data-automation-refresh]') as Element);

    expect(onRefresh.mock.calls).toEqual([[]]);
  });
});
