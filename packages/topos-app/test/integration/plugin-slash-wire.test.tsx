/**
 * Wire：**插件贡献的斜杠命令真的从宿主（`plugin.commands`）走到了输入框**，读不到时
 * 插件页说得出来、且能重试。
 *
 * 判据一律落在**链的两端**上：
 *
 *  1. 宿主答了命令表 → 用户敲 `/deploy prod` → 发给宿主的是**展开后的正文**；
 *  2. 宿主没答命令表 → 同一句话**原样**发出去（未注册的斜杠输入不许被静默吞掉）；
 *  3. 宿主读不到命令表 → 插件页出现错误提示，「重试」再问一次，成功后提示消失
 *     （读取失败不得静默成空表，design §23.6 S-PLUGIN-A2-05）；
 *  4. 首轮拉取只问 `plugin.commands`，旧 `plugin.kernel.*` 一条都不问。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { loadPluginCommands } from '@/features/capabilities/data/plugin-slash-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

import { createFakeHost } from '../fake-host.js';

afterEach(() => {
  cleanup();
});

const DEPLOY = {
  pluginId: 'acme',
  name: 'deploy',
  summary: '将当前分支发布到指定环境',
  argHint: '<环境>',
  action: { kind: 'send', template: '将当前分支发布到 {args} 环境' },
};

/** 宿主交来的一条被拒记录。`reason` 是 core 写的那句，界面不收它（里面是包级标识）。 */
const REJECTED = {
  pluginId: 'globex',
  name: 'deploy',
  code: 'plugin-conflict',
  reason: '宿主写的理由',
  counterparts: ['acme'],
};

async function waitUntil(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

function fakeBridge(replies: Readonly<Record<string, unknown>>): HostBridge & {
  readonly calls: Array<{ method: string }>;
} {
  const calls: Array<{ method: string }> = [];
  return {
    calls,
    call: vi.fn(async (method: string) => {
      calls.push({ method });
      const reply = replies[method];
      if (reply instanceof Error) {
        throw reply;
      }
      return reply;
    }),
  } as unknown as HostBridge & { readonly calls: Array<{ method: string }> };
}

/**
 * 起一个假宿主，让它按给定的表回答 `plugin.commands`。给一串答复时逐次取用，
 * 最后一份一直用下去（重试用例要「先失败、后成功」）。
 */
function hostWithCommands(...listings: readonly unknown[]): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const original = host.call.bind(host);
  let asked = 0;
  host.call = async (method, params) => {
    // **先走原来那一份**：它负责把这次调用记进 `calls`，用例据它等待首轮拉取。
    const fallback = await original(method, params);
    if (method !== 'plugin.commands') {
      return fallback;
    }
    const listing = listings[Math.min(asked, listings.length - 1)];
    asked += 1;
    if (listing instanceof Error) {
      throw listing;
    }
    return listing;
  };
  return host;
}

/** 在输入框里敲一句并提交，回宿主真正收到的那段文本。 */
async function submitThrough(
  host: ReturnType<typeof createFakeHost>,
  text: string,
): Promise<unknown> {
  render(<App bridge={host} />);
  await waitUntil(() => host.calls.some((one) => one.method === 'plugin.commands'));
  const form = document.querySelector('form') as HTMLFormElement;
  const input = document.querySelector('[name="text"]') as HTMLInputElement;
  input.value = text;
  fireEvent.submit(form);
  await waitUntil(() => host.calls.some((one) => one.method === 'session.submit'));
  return host.calls.find((one) => one.method === 'session.submit')?.params?.text;
}

describe('取数：plugin.commands', () => {
  it('走的就是那条方法，生效表与被拒表（种类与冲突对方）都带回来', async () => {
    const bridge = fakeBridge({
      'plugin.commands': { commands: [DEPLOY], rejected: [REJECTED] },
    });

    const listing = await loadPluginCommands(bridge);

    expect(bridge.calls).toEqual([{ method: 'plugin.commands' }]);
    expect(listing.commands).toEqual([
      {
        name: 'deploy',
        summary: '将当前分支发布到指定环境',
        argHint: '<环境>',
        action: { kind: 'send', template: '将当前分支发布到 {args} 环境' },
      },
    ]);
    expect(listing.rejected).toEqual([
      { pluginId: 'globex', name: 'deploy', code: 'plugin-conflict', counterparts: ['acme'] },
    ]);
  });

  /** 空表的意思是「全部生效」；拿它表示「不知道」是一句假话（S-PLUGIN-A2-05）。 */
  it('调用失败时抛出，不回空表', async () => {
    const bridge = fakeBridge({ 'plugin.commands': new Error('后台服务未响应') });

    await expect(loadPluginCommands(bridge)).rejects.toThrow();
  });

  it.each([undefined, {}, { commands: [] }, { commands: {}, rejected: [] }])(
    '应答不成形（%j）时同样抛出',
    async (reply) => {
      const bridge = fakeBridge({ 'plugin.commands': reply });

      await expect(loadPluginCommands(bridge)).rejects.toThrow();
    },
  );

  it('缺名字或缺动作的命令、认不出种类的拒绝整条丢掉', async () => {
    const bridge = fakeBridge({
      'plugin.commands': {
        commands: [{ name: 'x' }, { action: { kind: 'send', template: 'a' } }, DEPLOY],
        rejected: [{ name: 'y' }, { ...REJECTED, code: 'mystery' }, REJECTED],
      },
    });

    const listing = await loadPluginCommands(bridge);

    expect(listing.commands.map((one) => one.name)).toEqual(['deploy']);
    expect(listing.rejected.map((one) => one.code)).toEqual(['plugin-conflict']);
  });

  it('动作不在闭集里的行也丢掉——界面认不出的动作等于点了没反应', async () => {
    const bridge = fakeBridge({
      'plugin.commands': {
        commands: [{ ...DEPLOY, action: { kind: 'open-page', template: 'x' } }],
        rejected: [],
      },
    });

    await expect(loadPluginCommands(bridge)).resolves.toEqual({ commands: [], rejected: [] });
  });
});

describe('Wire：命令表一路接到输入框的提交路径', () => {
  it('宿主给了命令表时，发出去的是展开后的正文，命令本身没进去', async () => {
    const host = hostWithCommands({ commands: [DEPLOY], rejected: [] });

    await expect(submitThrough(host, '/deploy prod')).resolves.toBe('将当前分支发布到 prod 环境');
  });

  /**
   * **变异检验的观察点。** 把 `plugin.commands` 改成永远回空表（或者把
   * `App` 那一路的 `commands` 拆掉），上面那条会退化成这一条的样子——而这一条
   * 仍然绿，因为它正是"没有命令表"该有的行为。两条一起才钉得住。
   */
  it('宿主一条命令都没给时，同一句话原样发出去，不被静默吞掉', async () => {
    const host = hostWithCommands({ commands: [], rejected: [] });

    await expect(submitThrough(host, '/deploy prod')).resolves.toBe('/deploy prod');
  });
});

describe('Wire：首轮拉取与读取失败', () => {
  it('首轮拉取问 plugin.commands，旧的 plugin.kernel.* 一条都不问', async () => {
    const host = hostWithCommands({ commands: [], rejected: [] });

    render(<App bridge={host} />);
    await waitUntil(() => host.calls.some((one) => one.method === 'plugin.commands'));

    const methods = host.calls.map((one) => one.method);
    expect(methods.filter((one) => one.startsWith('plugin.kernel.'))).toEqual([]);
  });

  it('读取失败时插件页出现错误提示；重试再问一次，成功后提示消失', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const host = hostWithCommands(new Error('后台服务未响应'), { commands: [], rejected: [] });

    render(<App bridge={host} initial={{ ...initialState(), route: 'plugins' }} />);
    await waitUntil(() => document.querySelector('[data-plugin-commands-retry]') !== null);
    expect(document.querySelector('[role="alert"][data-plugin-commands-error]')).not.toBeNull();

    await user.click(document.querySelector('[data-plugin-commands-retry]')!);
    await waitUntil(() => document.querySelector('[data-plugin-commands-error]') === null);

    expect(host.calls.filter((one) => one.method === 'plugin.commands').length).toBe(2);
  });

  it('读取成功且没有被拒命令时，既没有错误提示也没有未生效段落', async () => {
    const host = hostWithCommands({ commands: [], rejected: [] });

    render(<App bridge={host} initial={{ ...initialState(), route: 'plugins' }} />);
    await waitUntil(() => host.calls.some((one) => one.method === 'plugin.commands'));
    await waitUntil(() => document.querySelector('[data-view="plugins"]') !== null);

    expect(document.querySelector('[data-plugin-commands-error]')).toBeNull();
    expect(document.querySelectorAll('[data-command-rejected]').length).toBe(0);
  });
});
