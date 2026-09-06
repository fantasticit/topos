/**
 * Wire：**插件贡献的斜杠命令真的从宿主走到了输入框**，被拒的那些真的说得出为什么。
 *
 * 这条链此前两头都在、中间是断的：core 收声明、core 裁撞名、`AppComposer` 有一个
 * `commands` 入参——而**没有任何一处把它们接起来**，`commands` 从来是缺省的空数组。
 * 本仓为这个形态栽过（`orphanJobsOf`：有实现、有用例、有导出，全仓零调用者）。
 *
 * 因此判据一律落在**链的两端**上：
 *
 *  1. 宿主答了命令表 → 用户敲 `/deploy prod` → 发给宿主的是**展开后的正文**；
 *  2. 宿主没答命令表 → 同一句话**原样**发出去（未注册的斜杠输入不许被静默吞掉）；
 *  3. 宿主报了一条命令没生效 → 插件页上**有那么一行，且带着宿主写的那句理由**。
 *
 * 第 2、3 两条同时是变异检验的观察点：把 RPC 改成回空表、或把 `rejected` 丢掉，
 * 各自当场红。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { ConnectorsPane } from '@/app/composition/AppPanes.js';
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

/** 宿主写的那句话，界面**一个字都不改写**。用例里当数据用，不当文案断言。 */
const REJECTED = {
  pluginId: 'globex',
  name: 'deploy',
  code: 'plugin-conflict',
  reason:
    '命令「/deploy」未启用：插件「acme」、「globex」都提供了同名命令，无法确定应当执行哪一个。' +
    '请停用其中一个插件，另一个插件提供的该命令即可生效。',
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

/** 起一个假宿主，让它按给定的表回答 `plugin.kernel.commands`。 */
function hostWithCommands(listing: unknown): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    // **先走原来那一份**：它负责把这次调用记进 `calls`，用例据它等待首轮拉取。
    const fallback = await original(method, params);
    if (method !== 'plugin.kernel.commands') {
      return fallback;
    }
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
  await waitUntil(() => host.calls.some((one) => one.method === 'plugin.kernel.commands'));
  const form = document.querySelector('form') as HTMLFormElement;
  const input = document.querySelector('[name="text"]') as HTMLInputElement;
  input.value = text;
  fireEvent.submit(form);
  await waitUntil(() => host.calls.some((one) => one.method === 'session.submit'));
  return host.calls.find((one) => one.method === 'session.submit')?.params?.text;
}

describe('取数：plugin.kernel.commands', () => {
  it('走的就是那条方法，生效表与被拒表都带回来', async () => {
    const bridge = fakeBridge({
      'plugin.kernel.commands': { commands: [DEPLOY], rejected: [REJECTED] },
    });

    const listing = await loadPluginCommands(bridge);

    expect(bridge.calls).toEqual([{ method: 'plugin.kernel.commands' }]);
    expect(listing.commands).toEqual([
      {
        name: 'deploy',
        summary: '将当前分支发布到指定环境',
        argHint: '<环境>',
        action: { kind: 'send', template: '将当前分支发布到 {args} 环境' },
      },
    ]);
    expect(listing.rejected).toEqual([
      { pluginId: 'globex', name: 'deploy', reason: REJECTED.reason },
    ]);
  });

  /**
   * 多问一句不该让首轮拉取整个失败——那会让一台正常的机器弹出建工作区的引导
   * （`loadKernelPlugins` 同一条待遇）。代价是那台宿主上一条命令都没有，
   * 而它本来也没有这条路。
   */
  it('老宿主不认这条方法时给两张空表，而不是一次失败', async () => {
    const bridge = fakeBridge({ 'plugin.kernel.commands': new Error('未知方法') });

    await expect(loadPluginCommands(bridge)).resolves.toEqual({ commands: [], rejected: [] });
  });

  it('缺名字或缺动作的行整条丢掉——半份声明拦不住任何东西，却会占一行清单', async () => {
    const bridge = fakeBridge({
      'plugin.kernel.commands': {
        commands: [{ name: 'x' }, { action: { kind: 'send', template: 'a' } }, DEPLOY],
        rejected: [{ name: 'y' }, REJECTED],
      },
    });

    const listing = await loadPluginCommands(bridge);

    expect(listing.commands.map((one) => one.name)).toEqual(['deploy']);
    expect(listing.rejected.map((one) => one.name)).toEqual(['deploy']);
  });

  it('动作不在闭集里的行也丢掉——界面认不出的动作等于点了没反应', async () => {
    const bridge = fakeBridge({
      'plugin.kernel.commands': {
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
   * **变异检验的观察点。** 把 `plugin.kernel.commands` 改成永远回空表（或者把
   * `App` 那一路的 `commands` 拆掉），上面那条会退化成这一条的样子——而这一条
   * 仍然绿，因为它正是"没有命令表"该有的行为。两条一起才钉得住。
   */
  it('宿主一条命令都没给时，同一句话原样发出去，不被静默吞掉', async () => {
    const host = hostWithCommands({ commands: [], rejected: [] });

    await expect(submitThrough(host, '/deploy prod')).resolves.toBe('/deploy prod');
  });
});

describe('Wire：被拒的命令在插件页上说得出为什么', () => {
  it('每条被拒的命令占一行，且原样带着宿主写的那句理由', () => {
    render(
      <ConnectorsPane
        defaultTab="plugins"
        kernelPlugins={{ plugins: [], rejected: [] }}
        commandRejections={[{ pluginId: 'globex', name: 'deploy', reason: REJECTED.reason }]}
      />,
    );

    const rows = [...document.querySelectorAll('[data-command-rejected]')];
    expect(rows.map((one) => one.getAttribute('data-command-rejected'))).toEqual(['deploy']);
    // 理由是**这一屏唯一说得出为什么**的东西，且它必须是宿主那句原话。
    expect(rows[0]?.textContent?.includes(REJECTED.reason)).toBe(true);
  });

  it('一条都没被拒时不摆空行——没有对象时那句话不该被说出来', () => {
    render(
      <ConnectorsPane
        defaultTab="plugins"
        kernelPlugins={{ plugins: [], rejected: [] }}
        commandRejections={[]}
      />,
    );

    expect(document.querySelectorAll('[data-command-rejected]').length).toBe(0);
  });
});
