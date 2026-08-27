/**
 * 设置 → 诊断里的**导出定时任务诊断信息**。
 *
 * 它是为一类查不动的报障造的：现象出在另一台机器上，而判断"那次编辑到底落盘没有"
 * 需要的是盘上那份文档的原始字节与它的最后保存时刻——用户截图截不出来，口述也说不清。
 *
 * 三件事各有判据：点了真的发那条 RPC、导完把**落点原样摆出来**、以及"打开所在位置"
 * 接得上。**一条断言文案都没有**——措辞随时会改，而这几条守的是行为。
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

const EXPORTED_PATH = '/data-root/diagnostics/automation-20260826T101112.json';

const READY: Record<string, unknown> = {
  'workspace.list': [{ id: 'ws1', name: 'ws1' }],
  'model.list': {
    profiles: [{ id: 'm1', displayName: 'm1', baseUrl: 'x', model: 'y' }],
    currentId: 'm1',
  },
  'desktop.settings': { displayName: '老赵', workspaceId: 'ws1' },
  'automation.export': { path: EXPORTED_PATH, taskCount: 2, runCount: 7 },
  'automation.reveal-export': { path: '/data-root/diagnostics' },
};

function renderApp(answers: Record<string, unknown>, calls: Call[] = []): void {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  const bridge = {
    ...host,
    async call(method: string, params?: Record<string, unknown>) {
      calls.push({ method, params });
      if (method in answers) {
        const answer = answers[method];
        if (answer instanceof Error) {
          throw answer;
        }
        return answer;
      }
      return inner(method, params);
    },
  } as unknown as HostBridge;
  render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
}

async function openDiagnostics(): Promise<void> {
  const button = await waitFor(() => {
    const found = document.querySelector('[data-settings-pane="diagnostics"]');
    if (found === null) {
      throw new Error('设置里没有「诊断」这一格');
    }
    return found as HTMLElement;
  });
  await userEvent.click(button);
}

async function clickExport(): Promise<void> {
  const button = await waitFor(() => {
    const found = document.querySelector('[data-automation-export]');
    if (found === null) {
      throw new Error('诊断页上没有导出入口');
    }
    return found as HTMLElement;
  });
  await userEvent.click(button);
}

describe('设置 → 诊断：导出定时任务诊断信息', () => {
  it('点了导出就发那条 RPC', async () => {
    const calls: Call[] = [];
    renderApp(READY, calls);
    await openDiagnostics();

    await clickExport();

    await waitFor(() => {
      expect(calls.some((one) => one.method === 'automation.export')).toBe(true);
    });
  });

  /**
   * **落点要原样摆在屏幕上。**
   *
   * 用户下一步要做的事是"去那个位置把文件取出来发给我"，而他手上唯一能拿来找的
   * 就是这串路径。导完只说一句"已导出"，等于让他自己去猜文件在哪。
   */
  it('导完把落点原样摆出来', async () => {
    renderApp(READY);
    await openDiagnostics();

    await clickExport();

    const shown = await waitFor(() => {
      const found = document.querySelector('[data-automation-export-path]');
      if (found === null) {
        throw new Error('导出之后没有摆出落点');
      }
      return found as HTMLElement;
    });
    expect(shown.textContent ?? '').toContain(EXPORTED_PATH);
  });

  it('导完之后「打开所在位置」接得上宿主那条方法', async () => {
    const calls: Call[] = [];
    renderApp(READY, calls);
    await openDiagnostics();
    await clickExport();

    const reveal = await waitFor(() => {
      const found = document.querySelector('[data-automation-export-reveal]');
      if (found === null) {
        throw new Error('导出之后没有「打开所在位置」');
      }
      return found as HTMLElement;
    });
    await userEvent.click(reveal);

    await waitFor(() => {
      expect(calls.some((one) => one.method === 'automation.reveal-export')).toBe(true);
    });
  });

  /**
   * **一次失败之后，上一次那串路径必须从屏幕上撤掉。**
   *
   * 留着它的后果不是"多显示了一行"：那串路径指向的是一份**旧**文件，而用户刚点过
   * 导出、屏幕上又摆着一个位置——他会把那份旧的发出来，而我们会拿着一份与现场对不上的
   * 数据查半天。这一条是变异检验揪出来的：把"失败时清掉上一次的成功"整行删掉，
   * 其余四条用例一条都不红。
   */
  it('先成功后失败时，旧的落点不许还留在屏幕上', async () => {
    let nth = 0;
    const answers: Record<string, unknown> = {
      ...READY,
      'automation.export': undefined,
    };
    const host = createFakeHost();
    const inner = host.call.bind(host);
    const bridge = {
      ...host,
      async call(method: string, params?: Record<string, unknown>) {
        if (method === 'automation.export') {
          nth += 1;
          if (nth === 1) {
            return { path: EXPORTED_PATH, taskCount: 1, runCount: 1 };
          }
          throw new Error('磁盘没有空间了');
        }
        return method in answers && answers[method] !== undefined
          ? answers[method]
          : inner(method, params);
      },
    } as unknown as HostBridge;
    render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
    await openDiagnostics();

    await clickExport();
    await waitFor(() => {
      expect(document.querySelector('[data-automation-export-path]')).not.toBeNull();
    });
    await clickExport();

    await waitFor(() => {
      expect(document.querySelector('[data-automation-export-error]')).not.toBeNull();
    });
    expect(document.querySelector('[data-automation-export-path]')).toBeNull();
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
        if (method === 'automation.export') {
          nth += 1;
          if (nth === 1) {
            return { path: EXPORTED_PATH, taskCount: 1, runCount: 1 };
          }
          // 第二次**挂住不返回**：这一条要看的正是"还没有结果"的那一屏。
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return {
            path: '/data-root/diagnostics/automation-later.json',
            taskCount: 1,
            runCount: 1,
          };
        }
        return method in READY ? READY[method] : inner(method, params);
      },
    } as unknown as HostBridge;
    render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
    await openDiagnostics();

    await clickExport();
    await waitFor(() => {
      expect(document.querySelector('[data-automation-export-path]')).not.toBeNull();
    });
    await clickExport();

    await waitFor(() => {
      expect(document.querySelector('[data-automation-export-path]')).toBeNull();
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
    const host = createFakeHost();
    const inner = host.call.bind(host);
    const bridge = {
      ...host,
      async call(method: string, params?: Record<string, unknown>) {
        if (method === 'automation.export') {
          nth += 1;
          return { path: `${EXPORTED_PATH}-${String(nth)}`, taskCount: 1, runCount: 1 };
        }
        if (method === 'automation.reveal-export') {
          throw new Error('这台机器上打不开文件管理器');
        }
        return method in READY ? READY[method] : inner(method, params);
      },
    } as unknown as HostBridge;
    render(<App initial={{ ...initialState(), overlay: 'settings' }} bridge={bridge} />);
    await openDiagnostics();

    await clickExport();
    const reveal = await waitFor(() => {
      const found = document.querySelector('[data-automation-export-reveal]');
      if (found === null) {
        throw new Error('导出之后没有「打开所在位置」');
      }
      return found as HTMLElement;
    });
    await userEvent.click(reveal);
    await waitFor(() => {
      expect(document.querySelector('[data-automation-reveal-error]')).not.toBeNull();
    });

    await clickExport();

    await waitFor(() => {
      expect(document.querySelector('[data-automation-export-path]')?.textContent ?? '').toContain(
        `${EXPORTED_PATH}-2`,
      );
    });
    expect(document.querySelector('[data-automation-reveal-error]')).toBeNull();
  });

  /**
   * **导不出来要看得见。**
   *
   * 这一段与整页其余部分互斥不了——它旁边那几项自检仍然是真的。把一次导出失败画成
   * 一片空白，用户会以为自己没点中。
   */
  it('导出失败时把宿主那句原样摆出来，不是一片空白', async () => {
    renderApp({ ...READY, 'automation.export': new Error('磁盘没有空间了') });
    await openDiagnostics();

    await clickExport();

    const failed = await waitFor(() => {
      const found = document.querySelector('[data-automation-export-error]');
      if (found === null) {
        throw new Error('导出失败时屏幕上什么都没说');
      }
      return found as HTMLElement;
    });
    expect(failed.textContent ?? '').toContain('磁盘没有空间了');
  });
});
