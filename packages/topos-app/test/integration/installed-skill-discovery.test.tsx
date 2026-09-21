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
import { refreshSkills } from '@/features/skill-catalog/data/catalog-refresh.js';
import { parseClientEnvelope } from '@/platform/host/contracts/client-envelope.js';

import { createFakeHost } from '../fake-host.js';

afterEach(() => {
  cleanup();
});

interface Deferred<Value> {
  readonly promise: Promise<Value>;
  readonly resolve: (value: Value) => void;
}

function deferred<Value>(): Deferred<Value> {
  let resolve = (_value: Value): void => undefined;
  const promise = new Promise<Value>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function completedOnboardingResult(method: string): unknown | undefined {
  if (method === 'desktop.settings') {
    return { nameSkipped: true };
  }
  if (method === 'model.list') {
    return {
      currentId: 'm1',
      profiles: [{ id: 'm1', channelId: 'c1', remoteModelId: 'test-model' }],
    };
  }
  return undefined;
}

function catalogHost(workspaceId = 'w1') {
  const host = createFakeHost();
  const original = host.call.bind(host);
  let installed = false;
  let failRefresh = false;
  let malformedRefresh = false;
  host.call = async (method, params) => {
    const onboarding = completedOnboardingResult(method);
    if (onboarding !== undefined) {
      return onboarding;
    }
    if (method === 'workspace.list') {
      return [{ id: workspaceId, name: '产品研发' }];
    }
    if (method === 'skill.list') {
      host.calls.push(params === undefined ? { method } : { method, params });
      if (failRefresh) {
        throw new Error('目录暂时不可读');
      }
      if (malformedRefresh) {
        return {};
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
    returnMalformedRefresh() {
      malformedRefresh = true;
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

function callsOf(host: ReturnType<typeof createFakeHost>, method: string): number {
  return host.calls.filter((call) => call.method === method).length;
}

describe('模型安装技能后的界面刷新', () => {
  it('用户级通知只重读当前工作区技能，并让斜杠菜单与技能页同时更新', async () => {
    const user = userEvent.setup();
    const catalog = catalogHost();
    render(<App bridge={catalog.host} initial={{ ...initialState(), route: 'launchpad' }} />);
    await waitFor(() => {
      expect(skillListCalls(catalog.host)).toBe(1);
    });

    catalog.install();
    const expertsBefore = callsOf(catalog.host, 'expert.list');
    const workflowsBefore = callsOf(catalog.host, 'workflow.list');
    catalog.host.emit({ type: 'catalog', change: 'user-skills' });

    await waitFor(() => {
      expect(skillListCalls(catalog.host)).toBe(2);
    });
    expect(callsOf(catalog.host, 'expert.list')).toBe(expertsBefore);
    expect(callsOf(catalog.host, 'workflow.list')).toBe(workflowsBefore);
    await typeSlash(user);
    expect(
      document.querySelector('[data-slash-menu] [data-asset-id="research-kit"]'),
    ).not.toBeNull();

    await user.keyboard('{Escape}');
    await user.click(document.querySelector('[data-skill-toggle]')!);
    await user.click(document.querySelector('[data-plus-item="skill"]')!);
    await user.click(document.querySelector('[data-skill-manage]')!);
    await waitFor(() => {
      expect(
        document
          .querySelector('[data-main="skills"] [data-tab="skills"]')
          ?.closest('[role="tab"]')
          ?.getAttribute('aria-selected'),
      ).toBe('true');
      expect(
        document.querySelector(
          '[data-main="skills"] [data-connector-kind="skill"][data-asset-id="research-kit"]',
        ),
      ).not.toBeNull();
    });
  });

  it('不同工作区的窗口收到用户级通知后重读自己的工作区', async () => {
    const catalog = catalogHost('w2');
    render(<App bridge={catalog.host} initial={{ ...initialState(), route: 'launchpad' }} />);
    await waitFor(() => {
      expect(skillListCalls(catalog.host)).toBe(1);
    });

    catalog.install();
    catalog.host.emit({ type: 'catalog', change: 'user-skills' });

    await waitFor(() => {
      expect(skillListCalls(catalog.host)).toBe(2);
    });
    expect(
      catalog.host.calls.filter((call) => call.method === 'skill.list').at(-1)?.params,
    ).toEqual({ workspaceId: 'w2' });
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

    catalog.host.emit({ type: 'catalog', change: 'user-skills' });
    await waitFor(() => {
      expect(skillListCalls(catalog.host)).toBe(2);
    });
    await typeSlash(user);

    expect(
      document.querySelector('[data-slash-menu] [data-asset-id="research-kit"]'),
    ).not.toBeNull();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('刷新返回畸形数据时保留原有技能并报告错误', async () => {
    const user = userEvent.setup();
    const catalog = catalogHost();
    catalog.install();
    render(<App bridge={catalog.host} initial={{ ...initialState(), route: 'launchpad' }} />);
    await waitFor(() => {
      expect(skillListCalls(catalog.host)).toBe(1);
    });
    catalog.returnMalformedRefresh();

    catalog.host.emit({ type: 'catalog', change: 'user-skills' });
    await waitFor(() => {
      expect(skillListCalls(catalog.host)).toBe(2);
      expect(document.querySelector('[role="alert"]')).not.toBeNull();
    });
    await typeSlash(user);
    expect(
      document.querySelector('[data-slash-menu] [data-asset-id="research-kit"]'),
    ).not.toBeNull();
  });

  it('工作区加载期间收到通知会在加载完成后补读且旧结果不覆盖新目录', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    const initialSkills = deferred<unknown>();
    let skillReads = 0;
    host.call = async (method, params) => {
      const onboarding = completedOnboardingResult(method);
      if (onboarding !== undefined) {
        return onboarding;
      }
      if (method === 'workspace.list') {
        return [{ id: 'w1', name: '产品研发' }];
      }
      if (method === 'skill.list') {
        host.calls.push(params === undefined ? { method } : { method, params });
        skillReads += 1;
        return skillReads === 1
          ? initialSkills.promise
          : [{ name: 'research-kit', description: '研究资料' }];
      }
      return original(method, params);
    };
    const user = userEvent.setup();
    render(<App bridge={host} initial={{ ...initialState(), route: 'launchpad' }} />);
    await waitFor(() => {
      expect(skillListCalls(host)).toBe(1);
    });

    host.emit({ type: 'catalog', change: 'user-skills' });
    initialSkills.resolve([]);

    await waitFor(() => {
      expect(skillListCalls(host)).toBe(2);
    });
    await typeSlash(user);
    expect(
      document.querySelector('[data-slash-menu] [data-asset-id="research-kit"]'),
    ).not.toBeNull();
  });

  it('同一工作区的旧加载在刷新后回灌时会再次读取最新技能', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    const staleExperts = deferred<unknown>();
    let installed = false;
    let skillReads = 0;
    let staleExpertBlocked = false;
    host.call = async (method, params) => {
      const onboarding = completedOnboardingResult(method);
      if (onboarding !== undefined) {
        return onboarding;
      }
      if (method === 'workspace.list') {
        return [
          { id: 'w1', name: '产品研发' },
          { id: 'w2', name: '交付验证' },
        ];
      }
      if (method === 'skill.list') {
        host.calls.push(params === undefined ? { method } : { method, params });
        skillReads += 1;
        return installed ? [{ name: 'research-kit', description: '研究资料' }] : [];
      }
      if (method === 'expert.list') {
        host.calls.push(params === undefined ? { method } : { method, params });
        if (skillReads === 2 && !staleExpertBlocked) {
          staleExpertBlocked = true;
          return staleExperts.promise;
        }
        return [];
      }
      return original(method, params);
    };
    const user = userEvent.setup();
    render(<App bridge={host} initial={{ ...initialState(), route: 'launchpad' }} />);
    const workspace = await waitFor(() => {
      expect(skillReads).toBe(1);
      const found = document.querySelector('[data-select-workspace="w2"]');
      expect(found).not.toBeNull();
      return found!;
    });

    await user.click(workspace);
    await waitFor(() => {
      expect(skillReads).toBe(2);
      expect(staleExpertBlocked).toBe(true);
    });
    installed = true;
    host.emit({ type: 'catalog', change: 'user-skills' });
    await waitFor(() => {
      expect(skillReads).toBe(3);
    });

    staleExperts.resolve([]);
    await waitFor(() => {
      expect(skillReads).toBe(4);
    });
    await typeSlash(user);
    expect(
      document.querySelector('[data-slash-menu] [data-asset-id="research-kit"]'),
    ).not.toBeNull();
  });
});

describe('资产目录失效信封的解码', () => {
  it('只接受用户技能目录失效这一种受支持的变化', () => {
    expect(parseClientEnvelope({ type: 'catalog', change: 'user-skills' })).toEqual({
      type: 'catalog',
      change: 'user-skills',
    });
    expect(parseClientEnvelope({ type: 'catalog' })).toBeUndefined();
    expect(parseClientEnvelope({ type: 'catalog', change: 'workspace-assets' })).toBeUndefined();
  });

  it('技能清单里的畸形条目同样不能被解释成空目录', async () => {
    const host = createFakeHost();
    host.call = async () => [{ description: '缺少名称' }];

    await expect(refreshSkills(host, 'w1')).rejects.toBeInstanceOf(Error);
  });
});
