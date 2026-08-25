/**
 * 知识库那一条 `/wiki` **在桌面端也走得到界面**（tasks 6.2 / 6.3）。
 *
 * ## 它为什么不在 `plugin-command-rpc.test.ts` 里
 *
 * 那一份守的是**三方 `.mjs` 插件**那条链（种包 → 授信 → `import()` →
 * `addSlashCommand` → 撞名裁决）。知识库根本不走那条路：它是仓内的编译期能力块，
 * 由本组合根直接装配，命令声明是**编译期就在**的一份 `PluginCommandSource`。
 * 两条来源并排进同一次 `resolvePluginCommands`，但"它从哪来"是两件事，分开测。
 *
 * ## 三条，各守一处
 *
 *  1. **一个三方插件都没装的机器上，命令表里也有它**——这是 Wire 那一跳。漏接的
 *     现象是没有现象：用户敲 `/wiki 某段话`，界面把它当成"未注册的斜杠输入"原样发
 *     出去，还会在转录里把它画成一枚名叫 `wiki` 的技能芯片（`slash.ts` 的
 *     `skillCapsuleOf`），而没有任何一处报错。
 *  2. **动作与模板是界面真正要用的那两样**——`slashSubmissionOf` 只认这两个字段：
 *     `kind` 决定发还是填，`template` 决定发出去的是什么。
 *  3. **用户把「知识库」停用之后它就不该在表上**——命令还在而工具不在的话，敲下去
 *     的结果是模型收到一句"请记录进知识库"却一件相关工具都没有，它只会转头拿通用
 *     写入工具往沙箱里随手放个文件。
 */
import { describe, expect, it, vi } from 'vitest';

import { expandCommandTemplate } from '@topos/core/plugin-commands';
import { WIKI_COMMAND_NAME } from '@topos/plugin-wiki';

import { writeDisabledCapabilities } from '@/capability-state.js';
import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import { withHost } from './support.js';

/** 用户敲在 `/wiki` 后面的那段话。 */
const PAYLOAD = '季度复盘：三次事故的共同根因是同一份配置在两个地方各写了一遍。';

interface CommandListing {
  readonly commands: readonly {
    readonly pluginId: string;
    readonly name: string;
    readonly summary: string;
    readonly argHint?: string;
    readonly action: { readonly kind: string; readonly template: string };
  }[];
  readonly rejected: readonly { readonly name: string; readonly reason: string }[];
}

async function askCommands(host: ToposHost): Promise<CommandListing> {
  const response = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'plugin.kernel.commands',
  });
  const body = response as { result?: unknown; error?: unknown };
  if (body.error !== undefined) {
    throw new Error(`plugin.kernel.commands 报错：${JSON.stringify(body.error)}`);
  }
  return body.result as CommandListing;
}

function wikiEntryOf(listing: CommandListing): CommandListing['commands'][number] | undefined {
  return listing.commands.find((one) => one.name === WIKI_COMMAND_NAME);
}

describe('桌面端的命令表里有知识库那一条', () => {
  it('一个三方插件都没装的机器上照样有它，且带着提供方', async () => {
    const listing = await withHost(async (host) => askCommands(host), {
      pluginTrust: vi.fn(() => Promise.resolve(false)),
      onPluginNotice: () => undefined,
    });

    expect(listing.commands.map((one) => one.name)).toContain(WIKI_COMMAND_NAME);
    expect(wikiEntryOf(listing)?.pluginId.length).toBeGreaterThan(0);
    expect(listing.rejected).toEqual([]);
  });

  /**
   * **界面只认这两个字段。**
   *
   * `kind` 写成 `insert` 的话那段话会停在输入框里、永远不落盘；模板丢了参数落点的话
   * 发出去的是一句没有正文的指令。两种都不会有任何一处报错。
   */
  it('动作是 send，模板展开之后用户那段话一字不差地带着', async () => {
    const listing = await withHost(async (host) => askCommands(host), {
      pluginTrust: vi.fn(() => Promise.resolve(false)),
      onPluginNotice: () => undefined,
    });

    const wiki = wikiEntryOf(listing);
    expect(wiki?.action.kind).toBe('send');
    const expanded = expandCommandTemplate(wiki?.action.template ?? '', PAYLOAD);
    expect(expanded).toContain(PAYLOAD);
    expect(expanded).not.toBe(PAYLOAD);
  });

  /**
   * **停用「知识库」之后命令跟着消失。**
   *
   * 它与工具表、提示词节同一个开关（`capabilityEnabledSet`）。三者分家的现象是
   * 命令在、工具不在——模型收到一句"请记录进知识库"，手上却一件相关工具都没有。
   */
  it('用户把「知识库」停用之后，这一条不在表上', async () => {
    const listing = await withHost(
      async (host) => {
        await writeDisabledCapabilities(host.process.docs, new Set(['wiki']));
        return askCommands(host);
      },
      { pluginTrust: vi.fn(() => Promise.resolve(false)), onPluginNotice: () => undefined },
    );

    expect(listing.commands.map((one) => one.name)).not.toContain(WIKI_COMMAND_NAME);
    // 它是**没被贡献**，不是被拒——被拒要说给用户听，而这里没有任何事需要解释。
    expect(listing.rejected.map((one) => one.name)).not.toContain(WIKI_COMMAND_NAME);
  });
});
