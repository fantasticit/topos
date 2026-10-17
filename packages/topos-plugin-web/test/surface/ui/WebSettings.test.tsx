// @vitest-environment jsdom
/**
 * 配置页（S-WEB-02 ～ 05）的行为：两行状态按枚举分档、确认框出现条件、保存被拒整页不落盘、放弃更改、
 * 恢复默认搜索服务、读取失败重试。端口是替身；判数据属性与调用，不判措辞。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { WebSettingsSaveResult } from '@/settings-contract';
import type { WebSettingsPort } from '@/surface/settings-port';
import { WebSettings } from '@/surface/ui/WebSettings';

afterEach(cleanup);

const FORM = {
  endpoint: null,
  allowOtherChannel: false,
  proxy: null,
  noProxy: [],
  allowFakeIp: false,
};

const DEFAULT: WebSettingsSaveResult = {
  search: {
    kind: 'ready-default',
    profileName: 'DeepSeek Chat',
    channelName: 'DeepSeek',
    endpointHost: 'api.deepseek.com',
    deepSeekChannel: true,
  },
  network: { kind: 'direct' },
  form: FORM,
};

const OTHER: WebSettingsSaveResult = {
  ...DEFAULT,
  search: {
    kind: 'channel-unsupported',
    profileName: 'GPT',
    channelName: 'OpenAI',
    deepSeekChannel: false,
  },
};

function portWith(
  initial: WebSettingsSaveResult,
  overrides: Partial<WebSettingsPort> = {},
): WebSettingsPort {
  return {
    read: vi.fn(async () => initial),
    save: vi.fn(async () => initial),
    resetProvider: vi.fn(async () => initial),
    ...overrides,
  };
}

function attr(container: HTMLElement, name: string): string | undefined {
  return container.querySelector<HTMLElement>(`[${name}]`)?.getAttribute(name) ?? undefined;
}

async function ready(container: HTMLElement): Promise<void> {
  await waitFor(() => expect(attr(container, 'data-web-settings')).toBe('ready'));
}

function input(container: HTMLElement, field: string): HTMLInputElement {
  return container.querySelector<HTMLInputElement>(`[data-web-field="${field}"] input`)!;
}

describe('「网页访问」配置页', () => {
  it('缺省态：两行状态都是缺省档、不带标记；DeepSeek 渠道不出现确认框', async () => {
    const { container } = render(<WebSettings port={portWith(DEFAULT)} />);

    await ready(container);
    expect(attr(container, 'data-web-search-status')).toBe('ready-default');
    expect(attr(container, 'data-web-network-status')).toBe('direct');
    expect(container.querySelector('[data-web-status-tone="warn"]')).toBeNull();
    expect(container.querySelector('[data-web-confirm]')).toBeNull();
  });

  it('非 DeepSeek 渠道：状态带标记，出现确认框', async () => {
    const { container } = render(<WebSettings port={portWith(OTHER)} />);

    await ready(container);
    expect(attr(container, 'data-web-status-tone')).toBe('warn');
    expect(container.querySelector('[data-web-confirm]')).not.toBeNull();
  });

  it('未指定档案：不出现确认框', async () => {
    const unbound = { ...DEFAULT, search: { kind: 'unbound' as const, deepSeekChannel: false } };
    const { container } = render(<WebSettings port={portWith(unbound)} />);

    await ready(container);
    expect(container.querySelector('[data-web-confirm]')).toBeNull();
  });

  it('保存把两节作为一份表单交给端口（例外表按逗号拆开）', async () => {
    const save = vi.fn<WebSettingsPort['save']>(async (form) => ({ ...DEFAULT, form }));
    const { container } = render(<WebSettings port={portWith(DEFAULT, { save })} />);
    await ready(container);

    await userEvent.type(input(container, 'proxy'), 'http://127.0.0.1:7890');
    await userEvent.type(input(container, 'no-proxy'), '.edu.cn, mirrors.test');
    await userEvent.click(container.querySelector<HTMLElement>('[data-web-fake-ip]')!);
    await userEvent.click(container.querySelector<HTMLElement>('[data-web-save]')!);

    expect(save).toHaveBeenCalledWith({
      ...FORM,
      proxy: 'http://127.0.0.1:7890',
      noProxy: ['.edu.cn', 'mirrors.test'],
      allowFakeIp: true,
    });
    await waitFor(() => expect(container.querySelector('[data-web-saved]')).not.toBeNull());
  });

  it('保存被拒：逐项标出问题，输入保留，状态行仍是已保存的值', async () => {
    const save = vi.fn<WebSettingsPort['save']>(async () => ({
      ...DEFAULT,
      rejected: { proxy: 'proxy-not-http', noProxy: 'no-proxy-without-proxy' },
    }));
    const { container } = render(<WebSettings port={portWith(DEFAULT, { save })} />);
    await ready(container);

    await userEvent.type(input(container, 'proxy'), '127.0.0.1:7890');
    await userEvent.click(container.querySelector<HTMLElement>('[data-web-save]')!);

    await waitFor(() =>
      expect(
        [...container.querySelectorAll<HTMLElement>('[data-web-field-error]')].map(
          (one) => one.dataset.webFieldError,
        ),
      ).toEqual(['proxy-not-http', 'no-proxy-without-proxy']),
    );
    expect(input(container, 'proxy').value).toBe('127.0.0.1:7890');
    expect(input(container, 'proxy').getAttribute('aria-invalid')).toBe('true');
    expect(attr(container, 'data-web-network-status')).toBe('direct');
  });

  it('放弃更改：恢复为已保存的值，保存按钮回到不可用', async () => {
    const { container } = render(<WebSettings port={portWith(DEFAULT)} />);
    await ready(container);
    const save = container.querySelector<HTMLButtonElement>('[data-web-save]')!;
    expect(save.disabled).toBe(true);

    await userEvent.type(input(container, 'endpoint'), 'https://s.test/m');
    expect(save.disabled).toBe(false);
    await userEvent.click(container.querySelector<HTMLElement>('[data-web-discard]')!);

    expect([input(container, 'endpoint').value, save.disabled]).toEqual(['', true]);
  });

  it('服务商无法识别：「恢复默认搜索服务」调端口并按答复重画', async () => {
    const unknown = {
      ...DEFAULT,
      search: { ...DEFAULT.search, kind: 'provider-unknown' as const },
    };
    const resetProvider = vi.fn(async () => DEFAULT);
    const { container } = render(<WebSettings port={portWith(unknown, { resetProvider })} />);
    await ready(container);

    await userEvent.click(container.querySelector<HTMLElement>('[data-web-reset-provider]')!);

    expect(resetProvider).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(attr(container, 'data-web-search-status')).toBe('ready-default'));
  });

  it('保存失败（非被拒）→ 行内说明', async () => {
    const save = vi.fn(async () => Promise.reject(new Error('')));
    const { container } = render(<WebSettings port={portWith(DEFAULT, { save })} />);
    await ready(container);

    await userEvent.type(input(container, 'endpoint'), 'https://s.test/m');
    await userEvent.click(container.querySelector<HTMLElement>('[data-web-save]')!);

    await waitFor(() => expect(container.querySelector('[data-web-save-failed]')).not.toBeNull());
  });

  it('读取失败 → 错误态带重试；重试成功后进入正常页', async () => {
    const read = vi
      .fn<WebSettingsPort['read']>()
      .mockRejectedValueOnce(new Error('暂时无法读取。'))
      .mockResolvedValueOnce(DEFAULT);
    const { container } = render(<WebSettings port={portWith(DEFAULT, { read })} />);

    await waitFor(() =>
      expect(container.querySelector('[data-web-settings-error]')).not.toBeNull(),
    );
    await userEvent.click(screen.getByRole('button'));

    await ready(container);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
