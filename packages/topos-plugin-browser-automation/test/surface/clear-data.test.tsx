/**
 * 设置页「清除浏览数据」的行为（本 change 初稿 v1 的 S7）：点击先出确认对话框，取消与 Esc
 * 什么都不做；确认后才调后端，在途时不重复发起；成功与失败各有反馈，失败后可以重试。
 * 定位元素用角色与数据属性，不断言文案。
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { SETTINGS_CLEAR, SITES_LIST } from '@/settings-methods.js';
import { BrowserSettings } from '@/surface/BrowserSettings.js';

afterEach(cleanup);

const AVAILABLE = {
  available: true,
  name: 'Google Chrome',
  executable: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  source: 'standard',
};
const viewOf = (status: unknown) => ({
  revision: 3,
  executable: '',
  sitePolicy: 'interactions',
  status,
});

type ClearAnswer = () => Promise<unknown>;

/** 挂上设置页：读取答「可用」，清除的答复由用例给。 */
function mount(
  onClear: ClearAnswer = async () => ({ cleared: true }),
  status: unknown = AVAILABLE,
) {
  const callControl = vi.fn(async (method: string, _params?: Record<string, unknown>) => {
    if (method === SITES_LIST) {
      return { grants: [] };
    }
    return method === SETTINGS_CLEAR ? onClear() : viewOf(status);
  });
  const rendered = render(
    <BrowserSettings client={{ callControl } as unknown as PluginSurfaceClient} />,
  );
  const clearCalls = () => callControl.mock.calls.filter(([method]) => method === SETTINGS_CLEAR);
  return { clearCalls, unmount: rendered.unmount };
}

/** 一个由测试决定何时结束的答复。 */
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const pick = (selector: string) => document.querySelector<HTMLElement>(selector);
// 「清空」路径那枚按钮已经占了 clear 这个名字，清除浏览数据这一组用 wipe。
const clearButton = () => pick('[data-browser-wipe]');
const cancelButton = () => pick('[data-browser-wipe-cancel]');
const confirmButton = () => pick('[data-browser-wipe-confirm]');
const clearedNote = () => pick('[data-browser-wiped]');
const failedAlert = () => pick('[data-browser-wipe-failed]');
const dialog = () => screen.queryByRole('dialog');

async function ready(): Promise<HTMLElement> {
  await waitFor(() => expect(clearButton()).not.toBeNull());
  return clearButton()!;
}

/** 点入口按钮并等确认对话框出现。 */
async function openConfirm(): Promise<void> {
  fireEvent.click(await ready());
  await screen.findByRole('dialog');
}

async function confirm(): Promise<void> {
  await openConfirm();
  fireEvent.click(confirmButton()!);
}

describe('清除浏览数据：入口与确认', () => {
  it('浏览器不可用时没有这个入口', async () => {
    mount(undefined, { available: false, reason: 'not-found' });
    await waitFor(() => expect(pick('[data-browser-status]')).not.toBeNull());
    expect(clearButton()).toBeNull();
  });

  it('点击只打开确认对话框，不调后端；焦点落在取消按钮上', async () => {
    const { clearCalls } = mount();
    await openConfirm();
    expect(cancelButton()).not.toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(cancelButton()));
    expect(clearCalls()).toHaveLength(0);
  });

  it('取消：对话框关闭，什么都不发生，焦点还给入口按钮', async () => {
    const { clearCalls } = mount();
    await openConfirm();
    fireEvent.click(cancelButton()!);
    await waitFor(() => expect(dialog()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(clearButton()));
    expect(clearCalls()).toHaveLength(0);
    expect(clearButton()?.getAttribute('aria-busy')).toBe('false');
    expect(clearedNote()).toBeNull();
    expect(failedAlert()).toBeNull();
  });

  it('Esc 等于取消', async () => {
    const { clearCalls } = mount();
    await openConfirm();
    await waitFor(() => expect(document.activeElement).toBe(cancelButton()));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape', code: 'Escape', keyCode: 27 });
    await waitFor(() => expect(dialog()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(clearButton()));
    expect(clearCalls()).toHaveLength(0);
  });
});

describe('清除浏览数据：进行中、完成与失败', () => {
  it('确认后才调后端（不带任何参数）；在途时按钮标为忙且不可用，再点不重复发起', async () => {
    const answer = pending<unknown>();
    const { clearCalls } = mount(() => answer.promise);
    await confirm();
    await waitFor(() => expect(clearCalls()).toHaveLength(1));
    expect(clearCalls()[0]).toEqual([SETTINGS_CLEAR]);
    await waitFor(() => expect(dialog()).toBeNull());
    expect(clearButton()?.getAttribute('aria-busy')).toBe('true');
    expect(clearButton()?.getAttribute('aria-disabled')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(clearButton()));

    fireEvent.click(clearButton()!);
    expect(dialog()).toBeNull();
    expect(clearCalls()).toHaveLength(1);

    answer.resolve({ cleared: true });
    await waitFor(() => expect(clearButton()?.getAttribute('aria-busy')).toBe('false'));
    expect(clearCalls()).toHaveLength(1);
  });

  it('成功：按钮恢复，给出完成提示，没有失败提示', async () => {
    mount(async () => ({ cleared: true }));
    await confirm();
    await waitFor(() => expect(clearedNote()).not.toBeNull());
    expect(clearButton()?.getAttribute('aria-busy')).toBe('false');
    expect(clearButton()?.getAttribute('aria-disabled')).toBe('false');
    expect(failedAlert()).toBeNull();
  });

  it('完成提示只在本页这一次停留期间显示：离开再回来就没有了', async () => {
    const first = mount(async () => ({ cleared: true }));
    await confirm();
    await waitFor(() => expect(clearedNote()).not.toBeNull());
    first.unmount();
    mount();
    await ready();
    expect(clearedNote()).toBeNull();
  });

  it.each([
    ['后端答没有清除', async () => ({ cleared: false })],
    [
      '调用本身失败',
      async () => {
        throw new Error('unreachable');
      },
    ],
  ])('失败（%s）：页面给出带图标的提示，按钮恢复，没有完成提示', async (_name, answer) => {
    mount(answer);
    await confirm();
    await waitFor(() => expect(failedAlert()).not.toBeNull());
    expect(failedAlert()?.getAttribute('role')).toBe('alert');
    expect(failedAlert()?.querySelector('svg')).not.toBeNull();
    expect(clearButton()?.getAttribute('aria-busy')).toBe('false');
    expect(clearButton()?.getAttribute('aria-disabled')).toBe('false');
    expect(clearedNote()).toBeNull();
  });

  it('失败后可以重试：再次确认再调一次后端，成功后失败提示消失、完成提示出现', async () => {
    let attempt = 0;
    const { clearCalls } = mount(async () => ({ cleared: attempt++ > 0 }));
    await confirm();
    await waitFor(() => expect(failedAlert()).not.toBeNull());
    await waitFor(() => expect(dialog()).toBeNull());

    await confirm();
    await waitFor(() => expect(clearedNote()).not.toBeNull());
    expect(clearCalls()).toHaveLength(2);
    expect(failedAlert()).toBeNull();
  });

  it('再清一次时，上一次的完成提示与失败提示在开始时就收起', async () => {
    const answers = [Promise.resolve({ cleared: true }), pending<unknown>().promise];
    mount(() => answers.shift()!);
    await confirm();
    await waitFor(() => expect(clearedNote()).not.toBeNull());
    await waitFor(() => expect(dialog()).toBeNull());

    await confirm();
    await waitFor(() => expect(clearButton()?.getAttribute('aria-busy')).toBe('true'));
    expect(clearedNote()).toBeNull();
  });
});
