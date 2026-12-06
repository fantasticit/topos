/**
 * 设置页的行为：状态以后端答复为准；不可用时没有「打开浏览器」那一组；保存与打开在途时
 * 不重复提交；读取失败可以重试。定位元素用角色与数据属性，不断言文案。
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import {
  SETTINGS_OPEN,
  SETTINGS_READ,
  SETTINGS_REDETECT,
  SETTINGS_SAVE,
  SETTINGS_SITE_POLICY,
  SITES_LIST,
} from '@/settings-methods.js';
import { BrowserSettings } from '@/surface/BrowserSettings.js';

afterEach(cleanup);

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const AVAILABLE = {
  available: true,
  name: 'Google Chrome',
  executable: CHROME,
  source: 'standard',
};
const NOT_FOUND = { available: false, reason: 'not-found' };

const view = (executable: string, status: unknown, extra: Record<string, unknown> = {}) => ({
  revision: 3,
  executable,
  sitePolicy: 'interactions',
  status,
  ...extra,
});

type Handler = (method: string, params?: Record<string, unknown>) => Promise<unknown>;

/** 「已授权的网站」一组答空列表，其余交给用例给的答复。 */
function mount(handler: Handler) {
  const callControl = vi.fn(async (method: string, params?: Record<string, unknown>) =>
    method === SITES_LIST ? { grants: [] } : handler(method, params),
  );
  render(<BrowserSettings client={{ callControl } as unknown as PluginSurfaceClient} />);
  return callControl;
}

/** 一个由测试决定何时结束的答复。 */
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const statusOf = () =>
  document.querySelector('[data-browser-status]')?.getAttribute('data-browser-status');
const redetectButton = () => document.querySelector<HTMLElement>('[data-browser-redetect]')!;
const openButton = () => document.querySelector<HTMLElement>('[data-browser-open]');
const pathInput = () => document.querySelector<HTMLInputElement>('[data-browser-path] input')!;
const saveButton = () => document.querySelector<HTMLElement>('[data-browser-save]')!;
const clearButton = () => document.querySelector<HTMLElement>('[data-browser-clear]')!;
const callsOf = (callControl: ReturnType<typeof mount>, method: string) =>
  callControl.mock.calls.filter(([called]) => called === method);

describe('本机浏览器状态', () => {
  it('按后端判据显示；重新检测问后端并换成新状态', async () => {
    const callControl = mount(async (method) =>
      method === SETTINGS_REDETECT
        ? view('', { ...AVAILABLE, version: '158.0.1' })
        : view('', NOT_FOUND),
    );
    await waitFor(() => expect(statusOf()).toBe('not-found'));
    fireEvent.click(redetectButton());
    await waitFor(() => expect(statusOf()).toBe('available'));
    expect(callsOf(callControl, SETTINGS_REDETECT)).toHaveLength(1);
  });

  it('重新检测在途时再点不重复发起', async () => {
    const answer = pending<unknown>();
    const callControl = mount(async (method) =>
      method === SETTINGS_REDETECT ? answer.promise : view('', NOT_FOUND),
    );
    await waitFor(() => expect(statusOf()).toBe('not-found'));
    fireEvent.click(redetectButton());
    fireEvent.click(redetectButton());
    answer.resolve(view('', AVAILABLE));
    await waitFor(() => expect(statusOf()).toBe('available'));
    expect(callsOf(callControl, SETTINGS_REDETECT)).toHaveLength(1);
  });

  it.each(['not-found', 'configured-invalid', 'cannot-run'])(
    '不可用（%s）时带一个图标，且没有「打开浏览器」那一组',
    async (reason) => {
      mount(async () => view('', { available: false, reason }));
      await waitFor(() => expect(statusOf()).toBe(reason));
      expect(document.querySelector('[data-browser-status] svg')).not.toBeNull();
      expect(document.querySelector('[data-browser-profile]')).toBeNull();
      expect(openButton()).toBeNull();
    },
  );
});

describe('打开浏览器', () => {
  it('可用时有这一组；点击调后端的打开，不带任何路径', async () => {
    const callControl = mount(async () => view('', AVAILABLE));
    await waitFor(() => expect(openButton()).not.toBeNull());
    fireEvent.click(openButton()!);
    await waitFor(() => expect(callsOf(callControl, SETTINGS_OPEN)).toHaveLength(1));
    expect(callsOf(callControl, SETTINGS_OPEN)[0]).toEqual([SETTINGS_OPEN]);
  });

  it('打开在途时再点不重复发起', async () => {
    const answer = pending<unknown>();
    const callControl = mount(async (method) =>
      method === SETTINGS_OPEN ? answer.promise : view('', AVAILABLE),
    );
    await waitFor(() => expect(openButton()).not.toBeNull());
    fireEvent.click(openButton()!);
    fireEvent.click(openButton()!);
    answer.resolve(view('', AVAILABLE));
    await waitFor(() => expect(openButton()?.getAttribute('aria-busy')).toBe('false'));
    expect(callsOf(callControl, SETTINGS_OPEN)).toHaveLength(1);
  });

  it('后端答无法启动：状态换成无法启动，这一组随之消失', async () => {
    mount(async (method) =>
      method === SETTINGS_OPEN
        ? view('', { available: false, reason: 'cannot-run' })
        : view('', AVAILABLE),
    );
    await waitFor(() => expect(openButton()).not.toBeNull());
    fireEvent.click(openButton()!);
    await waitFor(() => expect(statusOf()).toBe('cannot-run'));
    expect(openButton()).toBeNull();
  });

  it('调用本身失败：重新读取设置，按钮恢复可用', async () => {
    const callControl = mount(async (method) => {
      if (method === SETTINGS_OPEN) {
        throw new Error('unreachable');
      }
      return view('', AVAILABLE);
    });
    await waitFor(() => expect(openButton()).not.toBeNull());
    fireEvent.click(openButton()!);
    await waitFor(() => expect(callsOf(callControl, SETTINGS_READ)).toHaveLength(2));
    await waitFor(() => expect(openButton()?.getAttribute('aria-busy')).toBe('false'));
  });
});

describe('浏览器路径', () => {
  it('保存被拒不改状态并标出原因；改动输入后原因消失', async () => {
    mount(async (method, params) =>
      method === SETTINGS_SAVE && params?.executable === 'chrome'
        ? view('', NOT_FOUND, { rejected: 'not-absolute' })
        : view('', NOT_FOUND),
    );
    await waitFor(() => expect(statusOf()).toBe('not-found'));
    fireEvent.change(pathInput(), { target: { value: 'chrome' } });
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(
        document.querySelector('[data-browser-rejected]')?.getAttribute('data-browser-rejected'),
      ).toBe('not-absolute'),
    );
    expect(pathInput().getAttribute('aria-invalid')).toBe('true');
    expect(pathInput().getAttribute('aria-describedby')).toBe(
      document.querySelector('[data-browser-rejected]')?.id,
    );
    expect(statusOf()).toBe('not-found');
    fireEvent.change(pathInput(), { target: { value: '/opt/chrome' } });
    expect(document.querySelector('[data-browser-rejected]')).toBeNull();
  });

  it('保存带上读到的版本与去掉首尾空白的路径，成功后换成新状态；清空即保存空值', async () => {
    const callControl = mount(async (method, params) => {
      if (method !== SETTINGS_SAVE) {
        return view('', NOT_FOUND);
      }
      return {
        revision: 4,
        executable: params?.executable,
        sitePolicy: 'interactions',
        status:
          params?.executable === ''
            ? NOT_FOUND
            : { ...AVAILABLE, executable: params?.executable, source: 'configured' },
      };
    });
    await waitFor(() => expect(statusOf()).toBe('not-found'));
    fireEvent.change(pathInput(), { target: { value: ' /opt/browsers/chrome ' } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(statusOf()).toBe('available'));
    expect(document.querySelector('[data-browser-saved]')).not.toBeNull();
    expect(callControl).toHaveBeenCalledWith(SETTINGS_SAVE, {
      expectedRevision: 3,
      executable: '/opt/browsers/chrome',
    });
    fireEvent.click(clearButton());
    await waitFor(() => expect(statusOf()).toBe('not-found'));
    expect(callControl).toHaveBeenLastCalledWith(SETTINGS_SAVE, {
      expectedRevision: 4,
      executable: '',
    });
    expect(pathInput().value).toBe('');
  });

  it('保存在途时再点保存或清空都不重复提交', async () => {
    const answer = pending<unknown>();
    const callControl = mount(async (method) =>
      method === SETTINGS_SAVE ? answer.promise : view('/opt/old', AVAILABLE),
    );
    await waitFor(() => expect(statusOf()).toBe('available'));
    fireEvent.change(pathInput(), { target: { value: '/opt/new' } });
    fireEvent.click(saveButton());
    fireEvent.click(saveButton());
    fireEvent.click(clearButton());
    answer.resolve(view('/opt/new', AVAILABLE, { revision: 4 }));
    await waitFor(() => expect(document.querySelector('[data-browser-saved]')).not.toBeNull());
    expect(callsOf(callControl, SETTINGS_SAVE)).toHaveLength(1);
  });

  it('保存失败保留输入并给出提示，重试继续使用同一版本', async () => {
    let attempt = 0;
    const callControl = mount(async (method, params) => {
      if (method !== SETTINGS_SAVE) {
        return view('/opt/browser', AVAILABLE);
      }
      if (attempt++ === 0) {
        throw new Error('conflict');
      }
      return view(String(params?.executable), AVAILABLE, { revision: 4 });
    });
    await waitFor(() => expect(statusOf()).toBe('available'));
    fireEvent.change(pathInput(), { target: { value: '/opt/chromium' } });
    fireEvent.click(saveButton());
    await screen.findByRole('alert');
    expect(pathInput().value).toBe('/opt/chromium');
    fireEvent.click(saveButton());
    await waitFor(() => expect(callsOf(callControl, SETTINGS_SAVE)).toHaveLength(2));
    const [first, second] = callsOf(callControl, SETTINGS_SAVE);
    expect(first).toEqual([SETTINGS_SAVE, { expectedRevision: 3, executable: '/opt/chromium' }]);
    expect(second).toEqual(first);
  });
});

describe('读取失败', () => {
  it('给出提示与重试入口；重试成功后显示设置，提示消失', async () => {
    let attempt = 0;
    const callControl = mount(async () => {
      if (attempt++ === 0) {
        throw new Error('unreachable');
      }
      return view('', AVAILABLE);
    });
    const alert = await screen.findByRole('alert');
    expect(statusOf()).toBeUndefined();
    fireEvent.click(within(alert).getByRole('button'));
    await waitFor(() => expect(statusOf()).toBe('available'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(callsOf(callControl, SETTINGS_READ)).toHaveLength(2);
  });
});

describe('网站访问审批', () => {
  const policyOf = () =>
    document.querySelector('[data-browser-site-policy]')?.getAttribute('data-browser-site-policy');
  /** 打开下拉，点第 `index` 个选项（顺序：仅在操作网页时询问、访问每个新网站都询问）。 */
  const pick = async (index: number) => {
    fireEvent.mouseDown(
      document.querySelector('[data-browser-site-policy] .ant-select-selector') ??
        document.querySelector('[data-browser-site-policy] .ant-select')!,
    );
    await waitFor(() =>
      expect(document.querySelectorAll('.ant-select-item-option').length).toBeGreaterThan(index),
    );
    fireEvent.click(document.querySelectorAll('.ant-select-item-option')[index]!);
  };

  it('浏览器不可用时也在；按后端答复显示，选另一项以当前版本保存', async () => {
    const callControl = mount(async (method, params) =>
      method === SETTINGS_SITE_POLICY
        ? view('', NOT_FOUND, { revision: 4, sitePolicy: params?.sitePolicy })
        : view('', NOT_FOUND),
    );
    await waitFor(() => expect(policyOf()).toBe('interactions'));
    await pick(1);
    await waitFor(() => expect(policyOf()).toBe('every-site'));
    expect(callsOf(callControl, SETTINGS_SITE_POLICY)).toEqual([
      [SETTINGS_SITE_POLICY, { expectedRevision: 3, sitePolicy: 'every-site' }],
    ]);
  });

  it('保存失败时给出提示，选项回到后端的值；保存在途时下拉禁用', async () => {
    const answer = pending<unknown>();
    const callControl = mount(async (method) =>
      method === SETTINGS_SITE_POLICY ? answer.promise : view('', AVAILABLE),
    );
    await waitFor(() => expect(policyOf()).toBe('interactions'));
    await pick(1);
    await waitFor(() =>
      expect(
        document.querySelector('[data-browser-site-policy] .ant-select-disabled'),
      ).not.toBeNull(),
    );
    answer.resolve(Promise.reject(new Error('conflict')));
    await screen.findByRole('alert');
    expect(policyOf()).toBe('interactions');
    expect(callsOf(callControl, SETTINGS_SITE_POLICY)).toHaveLength(1);
  });
});
