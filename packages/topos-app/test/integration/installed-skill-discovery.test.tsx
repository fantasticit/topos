/**
 * 模型安装成功后，`/` 选择器与技能页必须在同一窗口里立即看到新技能。
 *
 * 两处一起验：它们应当共用工作区资产这一个状态源。只验“又调了一次 skill.list”会
 * 放过“请求发了、结果没灌进界面”的断线；各自手工塞数据又会放过两份清单漂移。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { parseClientEnvelope } from '@/platform/host/contracts/client-envelope.js';

import { createFakeHost } from '../fake-host.js';

afterEach(() => {
  cleanup();
});

function catalogHost() {
  const host = createFakeHost();
  const original = host.call.bind(host);
  let installed = false;
  let failRefresh = false;
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'w1', name: '产品研发' }];
    }
    if (method === 'skill.list') {
      host.calls.push(params === undefined ? { method } : { method, params });
      if (failRefresh) {
        throw new Error('目录暂时不可读');
      }
      return installed ? [{ name: 'research-kit', description: '研究资料' }] : [];
    }
    return original(method, params);
  };
  return {
    host,
    install() {
      installed = true;
    },
    failNextRefresh() {
      failRefresh = true;
    },
  };
}

async function typeSlash(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const input = await waitFor(() => {
    const found = document.querySelector('[data-composer-input]') as HTMLElement | null;
    expect(found).not.toBeNull();
    return found!;
  });
  input.focus();
  await user.keyboard('/');
}

function skillListCalls(host: ReturnType<typeof createFakeHost>): number {
  return host.calls.filter((call) => call.method === 'skill.list').length;
}

describe('模型安装技能后的界面刷新', () => {
  it('匹配工作区的通知让斜杠菜单与技能页同时出现新技能', async () => {
    const user = userEvent.setup();
    const catalog = catalogHost();
    render(<App bridge={catalog.host} initial={{ ...initialState(), route: 'launchpad' }} />);
    await waitFor(() => {
      expect(skillListCalls(catalog.host)).toBe(1);
    });

    catalog.install();
    catalog.host.emit({ type: 'catalog', workspaceId: 'w1' });

    await waitFor(() => {
      expect(skillListCalls(catalog.host)).toBe(2);
    });
    await typeSlash(user);
    expect(
      document.querySelector('[data-slash-menu] [data-asset-id="research-kit"]'),
    ).not.toBeNull();

    await user.click(document.querySelector('[data-nav="expert-skills"]')!);
    await waitFor(() => {
      expect(
        document.querySelector('[data-connector-kind="skill"][data-asset-id="research-kit"]'),
      ).not.toBeNull();
    });
  });

  it('其他工作区的通知不触发当前目录重读', async () => {
    const catalog = catalogHost();
    render(<App bridge={catalog.host} initial={{ ...initialState(), route: 'launchpad' }} />);
    await waitFor(() => {
      expect(skillListCalls(catalog.host)).toBe(1);
    });

    catalog.host.emit({ type: 'catalog', workspaceId: 'w2' });

    await waitFor(() => {
      expect(skillListCalls(catalog.host)).toBe(1);
    });
  });

  it('刷新失败时保留原有技能，不把目录清空', async () => {
    const user = userEvent.setup();
    const catalog = catalogHost();
    catalog.install();
    render(<App bridge={catalog.host} initial={{ ...initialState(), route: 'launchpad' }} />);
    await waitFor(() => {
      expect(skillListCalls(catalog.host)).toBe(1);
    });
    catalog.failNextRefresh();

    catalog.host.emit({ type: 'catalog', workspaceId: 'w1' });
    await waitFor(() => {
      expect(skillListCalls(catalog.host)).toBe(2);
    });
    await typeSlash(user);

    expect(
      document.querySelector('[data-slash-menu] [data-asset-id="research-kit"]'),
    ).not.toBeNull();
  });
});

describe('资产目录失效信封的解码', () => {
  it('必须带工作区标识；说不出属于哪里的通知一律丢掉', () => {
    expect(parseClientEnvelope({ type: 'catalog', workspaceId: 'w1' })).toEqual({
      type: 'catalog',
      workspaceId: 'w1',
    });
    expect(parseClientEnvelope({ type: 'catalog' })).toBeUndefined();
  });
});
