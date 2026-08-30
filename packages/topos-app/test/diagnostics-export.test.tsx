/**
 * 设置 → 诊断里的**导出诊断信息**。
 *
 * 它是为一类查不动的报障造的：现象出在另一台机器上，而判断"那次编辑到底落盘没有"
 * "这次到底跑了什么"需要的是盘上那些原始字节——用户截图截不出来，口述也说不清。
 *
 * 这一轮改的是**范围**：此前点一下就把这台机器上的全部定时任务连同提示词正文一次性
 * 导出去，用户没有任何办法只发出问题的那一条。现在点「导出」先弹清单，勾完才导，
 * 而包里多了每一次运行的完整过程。
 *
 * **绝大多数断言不碰文案**——措辞随时会改，而它们守的是行为。只有「清单上那几行说的
 * 话」那一组例外，且是**刻意的**：那一组守的就是措辞的判据本身（摆名称不摆标识、
 * 说"条"不说"次"、说"未能读取"不说"尚无"），三者都是"说错了不会有任何东西报错"的
 * 那一类。断的是**那个区别**，不是整句怎么写。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';
import type { HostBridge } from '@/host-bridge.js';

import { createFakeHost } from './fake-host.js';

afterEach(cleanup);

interface Call {
  readonly method: string;
  readonly params: Record<string, unknown> | undefined;
}

const EXPORTED_PATH = '/data-root/diagnostics/diagnostics-20260826T101112.json';

const TARGETS = {
  resources: [
    {
      owner: 'fixture',
      resourceId: 'daily-report',
      label: '每日晨报',
      detail: '7 条运行记录',
      sessionRefs: [{ sessionId: 'auto-daily-report-1780000000000', workspaceId: 'ws1' }],
    },
    { owner: 'fixture', resourceId: 'weekly-digest', label: '每周汇总', detail: '尚无运行记录' },
  ],
  sessions: [
    { sessionId: 's-hand', workspaceId: 'ws1', createdAt: 1_780_000_000_000, title: '手工开的' },
    {
      sessionId: 'auto-daily-report-1780000000000',
      workspaceId: 'ws1',
      createdAt: 1_780_000_100_000,
      title: '汇总昨天的进展。',
    },
  ],
  unreadableWorkspaces: [],
};

const RECEIPT = {
  path: EXPORTED_PATH,
  resourceCount: 1,
  sessionCount: 3,
  bytes: 2_048_000,
};

const READY: Record<string, unknown> = {
  'workspace.list': [{ id: 'ws1', label: 'ws1' }],
  'model.list': {
    profiles: [{ id: 'm1', displayName: 'm1', baseUrl: 'x', model: 'y' }],
    currentId: 'm1',
  },
  'desktop.settings': { displayName: '老赵', workspaceId: 'ws1' },
  'diagnostics.targets': TARGETS,
  'diagnostics.export': RECEIPT,
  'diagnostics.reveal-export': { path: '/data-root/diagnostics' },
};

function bridgeOf(
  answer: (method: string, params: Record<string, unknown> | undefined) => unknown,
): HostBridge {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  return {
    ...host,
    async call(method: string, params?: Record<string, unknown>) {
      const found = answer(method, params);
      if (found instanceof Error) {
        throw found;
      }
      return found === undefined ? inner(method, params) : found;
    },
  } as unknown as HostBridge;
}

function renderApp(answers: Record<string, unknown>, calls: Call[] = []): void {
  const bridge = bridgeOf((method, params) => {
    calls.push({ method, params });
    return method in answers ? answers[method] : undefined;
  });
  render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
}

async function need(selector: string, what: string): Promise<HTMLElement> {
  return await waitFor(() => {
    const found = document.querySelector(selector);
    if (found === null) {
      throw new Error(what);
    }
    return found as HTMLElement;
  });
}

async function openDiagnostics(): Promise<void> {
  await userEvent.click(
    await need('[data-settings-pane="diagnostics"]', '设置里没有「诊断」这一格'),
  );
}

/** 点那颗「导出」，等清单弹出来。 */
async function openPicker(): Promise<void> {
  await userEvent.click(await need('[data-diagnostics-export]', '诊断页上没有导出入口'));
  await need('[data-diagnostics-picker]', '点了导出却没有弹出可挑的清单');
}

async function pick(selector: string, what: string): Promise<void> {
  const row = await need(selector, what);
  const box = row.querySelector('input[type="checkbox"]');
  if (box === null) {
    throw new Error(`${what}：这一行上没有勾选框`);
  }
  await userEvent.click(box);
}

/** 按下弹窗里那颗「导出」。 */
async function confirm(): Promise<void> {
  await userEvent.click(await need('[data-diagnostics-picker-confirm]', '清单上没有导出按钮'));
}

const exportCalls = (calls: readonly Call[]): readonly Call[] =>
  calls.filter((one) => one.method === 'diagnostics.export');

describe('设置 → 诊断：挑选要导出的内容', () => {
  /**
   * **这一条是本轮改动的判据。**
   *
   * 点一下就导，与点一下先问"要导哪些"，在其余每一条用例上都表现得一模一样——
   * 唯一分得开它们的是：点完那一刻，导出那条 RPC **还没有**发出去。
   */
  it('点「导出」只弹清单，一个字节都还没导', async () => {
    const calls: Call[] = [];
    renderApp(READY, calls);
    await openDiagnostics();

    await openPicker();

    expect(exportCalls(calls)).toHaveLength(0);
    // 清单本身是问出来的，不是界面凭空编的。
    expect(calls.some((one) => one.method === 'diagnostics.targets')).toBe(true);
  });

  /**
   * **一条都没勾时导不出去。**
   *
   * 一份空包与一次导出失败，在屏幕上长得一模一样，而用户会把它发出来。
   */
  it('什么都没勾时「导出」是禁用的', async () => {
    renderApp(READY);
    await openDiagnostics();
    await openPicker();

    const button = await need('[data-diagnostics-picker-confirm]', '清单上没有导出按钮');
    expect(button.hasAttribute('disabled')).toBe(true);
  });

  /**
   * **勾中的那些要真的进到请求里。**
   *
   * 一个"收下勾选但照旧全导"的实现在别的每一条用例上都会绿——而用户以为自己只发了
   * 一条任务的正文，实际发出去的是这台机器上的全部。
   */
  it('勾中的定时任务与对话，原样进了导出请求', async () => {
    const calls: Call[] = [];
    renderApp(READY, calls);
    await openDiagnostics();
    await openPicker();

    await pick('[data-diagnostics-picker-resource="daily-report"]', '清单上没有那条定时任务');
    await pick('[data-diagnostics-picker-session="s-hand"]', '清单上没有那条对话');
    await confirm();

    await waitFor(() => {
      expect(exportCalls(calls)).toHaveLength(1);
    });
    expect(exportCalls(calls)[0]?.params).toEqual({
      plugins: { fixture: ['daily-report'] },
      sessionIds: ['s-hand'],
    });
  });

  /**
   * **没勾的那些一条都不许跟着走。**
   *
   * 与上一条不是同一件事：那条守的是"勾中的在里面"，一个把全部标识都塞进去的实现
   * 照样能过。这一条守的是"没勾的不在里面"。
   */
  it('没勾的那条定时任务不出现在请求里', async () => {
    const calls: Call[] = [];
    renderApp(READY, calls);
    await openDiagnostics();
    await openPicker();

    await pick('[data-diagnostics-picker-resource="daily-report"]', '清单上没有那条定时任务');
    await confirm();

    await waitFor(() => {
      expect(exportCalls(calls)).toHaveLength(1);
    });
    const sent = exportCalls(calls)[0]?.params as {
      plugins: Record<string, string[]>;
      sessionIds: string[];
    };
    expect(sent.plugins.fixture!).not.toContain('weekly-digest');
    expect(sent.sessionIds).toEqual([]);
  });

  /**
   * **上一次勾的不许留到下一次。**
   *
   * 盘上的东西在两次打开之间会变：勾中的那条可能已经被删掉了，而带着一批指向不存在
   * 标识的请求去导出，拿回来的是一份缺了东西的包，且没有一处说得出为什么。
   */
  it('关掉再打开，勾选清空、清单重拉', async () => {
    const calls: Call[] = [];
    renderApp(READY, calls);
    await openDiagnostics();
    await openPicker();
    await pick('[data-diagnostics-picker-resource="daily-report"]', '清单上没有那条定时任务');
    await userEvent.click(await need('[data-diagnostics-picker-cancel]', '清单上没有取消按钮'));

    await openPicker();

    const button = await need('[data-diagnostics-picker-confirm]', '清单上没有导出按钮');
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(calls.filter((one) => one.method === 'diagnostics.targets').length).toBeGreaterThan(1);
  });

  it('清单读不出来时把那句话摆出来，不是一片空白', async () => {
    renderApp({ ...READY, 'diagnostics.targets': new Error('后台服务没有响应') });
    await openDiagnostics();
    await openPicker();

    const failed = await need('[data-diagnostics-picker-error]', '清单读不出来时屏幕上什么都没说');
    expect(failed.textContent ?? '').toContain('后台服务没有响应');
  });
});

describe('设置 → 诊断：导出之后', () => {
  /**
   * **落点要原样摆在屏幕上。**
   *
   * 用户下一步要做的事是"去那个位置把文件取出来发给我"，而他手上唯一能拿来找的
   * 就是这串路径。导完只说一句"已导出"，等于让他自己去猜文件在哪。
   */
  it('导完把落点原样摆出来', async () => {
    renderApp(READY);
    await openDiagnostics();
    await openPicker();
    await pick('[data-diagnostics-picker-resource="daily-report"]', '清单上没有那条定时任务');
    await confirm();

    const shown = await need('[data-diagnostics-export-path]', '导出之后没有摆出落点');
    expect(shown.textContent ?? '').toContain(EXPORTED_PATH);
  });

  /**
   * **体积也要摆出来。**
   *
   * 包里现在装的是完整对话正文，一条跑了几百次的任务能让它涨到几百 MB。"这份东西
   * 发不发得出去"是用户自己要做的判断，而屏幕上只有一串路径时，他得打开文件管理器
   * 才看得到这件事。
   */
  it('导完顺带说清这份包有多大', async () => {
    renderApp(READY);
    await openDiagnostics();
    await openPicker();
    await pick('[data-diagnostics-picker-resource="daily-report"]', '清单上没有那条定时任务');
    await confirm();

    const shown = await need('[data-diagnostics-export-path]', '导出之后没有摆出落点');
    // 2_048_000 字节 = 2.0 MB。判的是那个数出现过，不是那句话怎么写。
    expect(shown.textContent ?? '').toContain('2.0');
  });

  it('导完之后「打开所在位置」接得上宿主那条方法', async () => {
    const calls: Call[] = [];
    renderApp(READY, calls);
    await openDiagnostics();
    await openPicker();
    await pick('[data-diagnostics-picker-resource="daily-report"]', '清单上没有那条定时任务');
    await confirm();

    await userEvent.click(
      await need('[data-diagnostics-export-reveal]', '导出之后没有「打开所在位置」'),
    );

    await waitFor(() => {
      expect(calls.some((one) => one.method === 'diagnostics.reveal-export')).toBe(true);
    });
  });

  /**
   * **导不出来要看得见。**
   *
   * 这一段与整页其余部分互斥不了——它旁边那几项自检仍然是真的。把一次导出失败画成
   * 一片空白，用户会以为自己没点中。
   */
  it('导出失败时把宿主那句原样摆出来，不是一片空白', async () => {
    renderApp({ ...READY, 'diagnostics.export': new Error('磁盘没有空间了') });
    await openDiagnostics();
    await openPicker();
    await pick('[data-diagnostics-picker-resource="daily-report"]', '清单上没有那条定时任务');
    await confirm();

    const failed = await need('[data-diagnostics-export-error]', '导出失败时屏幕上什么都没说');
    expect(failed.textContent ?? '').toContain('磁盘没有空间了');
  });
});

/** 走一遍完整流程：开清单 → 勾第一条定时任务 → 导出。 */
async function exportOnce(): Promise<void> {
  await openPicker();
  await pick('[data-diagnostics-picker-resource="daily-report"]', '清单上没有那条定时任务');
  await confirm();
}

describe('设置 → 诊断：旧落点不许赖在屏幕上', () => {
  /**
   * **一次失败之后，上一次那串路径必须从屏幕上撤掉。**
   *
   * 留着它的后果不是"多显示了一行"：那串路径指向的是一份**旧**文件，而用户刚点过
   * 导出、屏幕上又摆着一个位置——他会把那份旧的发出来，而我们会拿着一份与现场对不上的
   * 数据查半天。这一条是变异检验揪出来的：把"失败时清掉上一次的成功"整行删掉，
   * 其余用例一条都不红。
   */
  it('先成功后失败时，旧的落点不许还留在屏幕上', async () => {
    let nth = 0;
    const bridge = bridgeOf((method) => {
      if (method === 'diagnostics.export') {
        nth += 1;
        return nth === 1 ? RECEIPT : new Error('磁盘没有空间了');
      }
      return method in READY ? READY[method] : undefined;
    });
    render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
    await openDiagnostics();

    await exportOnce();
    await need('[data-diagnostics-export-path]', '第一次导出没有摆出落点');
    await exportOnce();

    await need('[data-diagnostics-export-error]', '第二次导出失败时屏幕上什么都没说');
    expect(document.querySelector('[data-diagnostics-export-path]')).toBeNull();
  });

  /**
   * **重导的那一刻，旧落点就该撤掉——不等结果。**
   *
   * 留着它的话，屏幕上会同时出现"正在导出"与一串指向**旧文件**的路径，而用户刚点过
   * 导出，正是最容易马上去复制那串路径的时刻。他会把旧的那份发出来。
   */
  it('第二次导出还没回来时，屏幕上不许还摆着上一次的落点', async () => {
    let release: (() => void) | undefined;
    let nth = 0;
    const host = createFakeHost();
    const inner = host.call.bind(host);
    const bridge = {
      ...host,
      async call(method: string, params?: Record<string, unknown>) {
        if (method === 'diagnostics.export') {
          nth += 1;
          if (nth === 1) {
            return RECEIPT;
          }
          // 第二次**挂住不返回**：这一条要看的正是"还没有结果"的那一屏。
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return { ...RECEIPT, path: '/data-root/diagnostics/diagnostics-later.json' };
        }
        return method in READY ? READY[method] : inner(method, params);
      },
    } as unknown as HostBridge;
    render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
    await openDiagnostics();

    await exportOnce();
    await need('[data-diagnostics-export-path]', '第一次导出没有摆出落点');
    await exportOnce();

    await waitFor(() => {
      expect(document.querySelector('[data-diagnostics-export-path]')).toBeNull();
    });
    release?.();
  });

  /**
   * **「打开所在位置」失败那句，不许跨过一次成功的导出活下来。**
   *
   * 它是 `ExportResult` 的组件内状态，而 React 会在同一位置复用同一个实例——于是
   * 上一次揭示的红字会挂在新导出的那串路径下面，读起来像是新那份也打不开。
   */
  it('揭示失败之后重导一次，那条红字跟着上一份一起走', async () => {
    let nth = 0;
    const bridge = bridgeOf((method) => {
      if (method === 'diagnostics.export') {
        nth += 1;
        return { ...RECEIPT, path: `${EXPORTED_PATH}-${String(nth)}` };
      }
      if (method === 'diagnostics.reveal-export') {
        return new Error('这台机器上打不开文件管理器');
      }
      return method in READY ? READY[method] : undefined;
    });
    render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
    await openDiagnostics();

    await exportOnce();
    await userEvent.click(
      await need('[data-diagnostics-export-reveal]', '导出之后没有「打开所在位置」'),
    );
    await need('[data-diagnostics-reveal-error]', '揭示失败时屏幕上什么都没说');

    await exportOnce();

    await waitFor(() => {
      expect(document.querySelector('[data-diagnostics-export-path]')?.textContent ?? '').toContain(
        `${EXPORTED_PATH}-2`,
      );
    });
    expect(document.querySelector('[data-diagnostics-reveal-error]')).toBeNull();
  });
});

describe('设置 → 诊断：清单上那几行说的话', () => {
  /**
   * **触发它的那条任务要摆名称，不能摆标识。**
   *
   * `automationTaskId` 是 `task-20260823T033000-4f2a` 这种机器生成的串
   * （`automation-commands.ts` 逐字写着"它不是给用户读的名字"）。原样摆出来，
   * 用户拿着它去「定时任务」里找，看到的是「每日晨报」，对不上号。
   */
  it('由定时任务触发的那一行，摆的是任务名称而不是它的标识', async () => {
    renderApp(READY);
    await openDiagnostics();
    await openPicker();

    const row = await need(
      '[data-diagnostics-picker-session="auto-daily-report-1780000000000"]',
      '清单上没有那条由触发开出来的对话',
    );
    const text = row.textContent ?? '';
    expect(text).toContain('每日晨报');
    // 标识一个字都不该出现在这一行上。
    expect(text).not.toContain('daily-report');
  });

  /**
   * **说「条运行记录」，不说「次运行」。**
   *
   * 一次成功的触发在盘上留两条记录，说成"2 次运行"时用户导出来只看到 1 段对话。
   * 判据落在**那个词**上而不是整句文案：措辞会改，"记录 vs 次数"这个区别不会。
   */
  it('运行记录那一格说的是「条」，不是「次运行」', async () => {
    renderApp(READY);
    await openDiagnostics();
    await openPicker();

    const row = await need(
      '[data-diagnostics-picker-resource="daily-report"]',
      '清单上没有那条定时任务',
    );
    const text = row.textContent ?? '';
    expect(text).toContain('7 条运行记录');
    expect(text).not.toContain('7 次运行');
  });

  /**
   * **数不出来时说"未能读取"，不说"尚无"。**
   *
   * 0 与缺席必须分得开：运行记录读不出来的那条任务恰恰最该被导出，而一句「尚无运行
   * 记录」会让用户判断它没什么可带的、跳过它。
   */
  it('宿主没给运行记录数时，那一格说的是没读到，而不是没有', async () => {
    renderApp({
      ...READY,
      'diagnostics.targets': {
        ...TARGETS,
        // 第一条整个不带 runCount（宿主数不出来那一档），第二条带 0（真的一条没有）。
        resources: [
          { owner: 'fixture', resourceId: 'daily-report', label: '每日晨报', detail: '未能读取' },
          {
            owner: 'fixture',
            resourceId: 'weekly-digest',
            label: '每周汇总',
            detail: '尚无运行记录',
          },
        ],
      },
    });
    await openDiagnostics();
    await openPicker();

    const unknown = await need(
      '[data-diagnostics-picker-resource="daily-report"]',
      '清单上没有那条定时任务',
    );
    const empty = await need(
      '[data-diagnostics-picker-resource="weekly-digest"]',
      '清单上没有另一条定时任务',
    );
    /*
     * **正反两面都要断。** 只写 `not.toContain('尚无运行记录')` 的话，把那一格改成
     * 什么都不显示（返回空串）它照样绿——而"没取到"这件事就从屏幕上消失了，
     * 与"一条都没有"重新变成同一个样子。
     */
    expect(unknown.textContent ?? '').toContain('未能读取');
    expect(unknown.textContent ?? '').not.toContain('尚无运行记录');
    expect(empty.textContent ?? '').toContain('尚无运行记录');
  });
});

describe('设置 → 诊断：筛选状态下的全选', () => {
  /**
   * **全选只加减屏幕上摆着的那些，不动被筛掉的。**
   *
   * 代码里为这件事专门写了 `rest = picked.filter(id => !ids.includes(id))`，而此前
   * 一条用例都没碰过它——一道没有用例守得住的防御留着只会让人以为它在起作用
   * （`rules/tdd-workflow.md`）。
   *
   * 序列就是那段注释点名的那个：先勾一条 → 打字筛出**别的** → 点全选。
   */
  it('先勾一条、再筛出别的、再点全选：先前那一条不会被悄悄取消', async () => {
    const calls: Call[] = [];
    renderApp(READY, calls);
    await openDiagnostics();
    await openPicker();

    await pick('[data-diagnostics-picker-resource="daily-report"]', '清单上没有那条定时任务');
    // 筛到只剩另一条。
    await userEvent.type(
      await need('input[data-diagnostics-picker-filter]', '清单上没有筛选框'),
      '每周',
    );
    await waitFor(() => {
      expect(
        document.querySelector('[data-diagnostics-picker-resource="daily-report"]'),
      ).toBeNull();
    });
    const group = await need(
      '[data-diagnostics-picker-group="插件资源"] [data-diagnostics-picker-all] input',
      '定时任务那一组没有全选',
    );
    await userEvent.click(group);
    await confirm();

    await waitFor(() => {
      expect(exportCalls(calls)).toHaveLength(1);
    });
    const sent = exportCalls(calls)[0]?.params as { plugins: Record<string, string[]> };
    // 两条都在：被筛掉的那条**没有**因为一次全选而丢掉。
    expect([...sent.plugins.fixture!].sort()).toEqual(['daily-report', 'weekly-digest']);
  });
});

/**
 * **名称查的是未筛选的全量表。**
 *
 * 查 `shown.tasks` 的话，用户在筛选框里打字把那条任务筛掉之后，对话那一行的名称会
 * 凭空消失——而那一行本身还在屏幕上。这个区别在不筛选时完全看不出来，所以要专门造
 * "任务被筛掉、对话还在"这个状态。
 */
describe('设置 → 诊断：筛掉任务之后，对话那一行的名称还在', () => {
  it('筛选把定时任务那一组清空，对话行仍然摆得出任务名称', async () => {
    renderApp(READY);
    await openDiagnostics();
    await openPicker();

    // 「汇总」只命中那条对话的首句，命不中任何一条任务的名称。
    await userEvent.type(
      await need('input[data-diagnostics-picker-filter]', '清单上没有筛选框'),
      '汇总昨天',
    );
    await waitFor(() => {
      expect(
        document.querySelector('[data-diagnostics-picker-resource="daily-report"]'),
      ).toBeNull();
    });

    const row = await need(
      '[data-diagnostics-picker-session="auto-daily-report-1780000000000"]',
      '筛选之后那条对话不见了',
    );
    expect(row.textContent ?? '').toContain('每日晨报');
  });
});
