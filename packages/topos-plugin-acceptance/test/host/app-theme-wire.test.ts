/**
 * 外观四件套要真的**装到模型面前**（TDD 的 Wire 那一步）。
 *
 * 写了工具、导出了、甚至有一整份用例——但组合根没装它，模型的工具表里根本没有它，
 * 等于没做。本仓真出过这个形态（`orphanJobsOf`：有实现、有用例、有导出，全仓零调用者）。
 * 这一条现在守的是 `@topos/plugin-app-theme` 那两件必须同进同出的事：配置键与
 * 工具贡献。**缺一件都不报错。**
 *
 * 判据落在**传输层收到的请求**上：那是模型真正看见的那一份。`agent.tools` 不作数
 * ——core 那边修过一个正是两者不一致的缺陷，`capabilities.test.ts` 顶上写着同一句。
 *
 * 还有一条同样要钉：外观搬去 `toolExtensions` 之后，`extraTools` 那个**单字段**只剩
 * 技能安装一个占用者。两类工具仍必须**共存**——那正是当初两处各写一个 `extraTools`
 * 时消失掉的东西，而覆盖没有任何一处会报错。
 */

import fs, { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  openSessionLog,
  replayEvents,
  type ModelStreamChunk,
  type ModelTransport,
  type TransportRequest,
} from '@topos/core';
import { toolPresentationReceiptOf } from '@topos/core/protocol';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import { pluginCatalogRowsOf, pluginSettingsPanesOf } from '@topos/app/plugin-catalog';
import { applyFrame, emptyTranscript, type GuiRow } from '@topos/app/transcript';
import appThemePlugin from '@topos/plugin-app-theme/plugin';
import skillPlugin from '@topos/plugin-skill/plugin';
import {
  activatePlugin,
  createPluginContributionRegistry,
  type PluginActivation,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';

import { readDesktopConfig } from '@/desktop-config.js';
import {
  APP_THEME_CHOICES,
  readUserSkin,
  themesRoot,
  userThemesLocation,
  writeUserSkin,
  type StoredSkin,
} from '@topos/plugin-app-theme';
import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';
import type { AgentEnvelope } from '@/types.js';

import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

/** 宿主缺省用户（`local`）名下的主题目录落点：平台 dataDir，含旧落点搬家。 */
const themesAt = (home: string) => userThemesLocation({ home }, 'local');

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const pluginContributions = createPluginContributionRegistry();
const activations: PluginActivation[] = [];
const pluginCatalog: PluginRuntimeCatalogEntry[] = [];

beforeAll(async () => {
  for (const [directory, module] of [
    ['topos-plugin-app-theme', appThemePlugin],
    ['topos-plugin-skill', skillPlugin],
  ] as const) {
    const packageRoot = path.resolve(process.cwd(), '..', directory);
    const manifest = parseToposPluginManifest(
      readFileSync(path.join(packageRoot, 'package.json'), 'utf8'),
    );
    pluginCatalog.push({
      manifest,
      source: 'bundled',
      packageRoot,
      digest: `fixture-${directory}`,
      nativeCapabilities: [],
      state: 'active',
    });
    activations.push(
      await activatePlugin({
        manifest,
        generation: 1,
        activate: module.activate,
        contributionSink: pluginContributions,
      }),
    );
  }
});

afterAll(async () => {
  for (const activation of activations.reverse()) {
    await activation.revoke();
  }
});

describe('外观设置面板的真实目录接线', () => {
  it('Host 目录保留设置放置，App 只生成一格且界面会话可打开', async () => {
    await withHost(
      async (host: ToposHost) => {
        await openWorkspace(host);
        const listReply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 'list-theme-settings-owner',
          method: 'plugin.list',
          params: {},
        });
        if (!('result' in listReply)) {
          throw new Error(`读取插件目录失败：${JSON.stringify(listReply)}`);
        }

        const rows = pluginCatalogRowsOf(listReply.result);
        const owner = rows.find((row) => row.id === '@topos/plugin-app-theme');
        if (owner === undefined) {
          throw new Error('应用主题没有进入 Host 插件目录。');
        }
        expect(owner.state).toBe('active');
        expect(
          owner.surfaces.find((surface) => surface.id === 'appearance-settings'),
        ).toMatchObject({
          slot: 'settings',
          lifecycle: 'runtime',
          settingsPlacement: 'pane',
          settingsGroup: 'preferences',
          description: '主题、壁纸、字体与动效',
        });

        expect(
          pluginSettingsPanesOf(rows)
            .filter((pane) => pane.surface.pluginId === owner.id)
            .map(({ key, group, title }) => ({ key, group, title })),
        ).toEqual([
          {
            key: 'plugin:@topos/plugin-app-theme:appearance-settings',
            group: 'preferences',
            title: '外观',
          },
        ]);

        const openReply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 'open-theme-settings-surface',
          method: 'plugin.surface.open',
          params: { pluginId: owner.id, surfaceId: 'appearance-settings' },
        });
        expect('result' in openReply ? openReply.result : null).toMatchObject({
          path: expect.stringMatching(/^\/plugin-surface\//u),
          sessionToken: expect.any(String),
        });
      },
      { pluginContributions, pluginCatalog },
    );
  });
});

/**
 * 外观这一组是延迟加载的（`openspec/changes/topos-deferred-capabilities`）：第一步先加载它，
 * 第二步的工具表才是「模型能用的外观工具」那一张。
 */
const LOAD_THEME = { name: 'load_capability', input: { names: ['app-theme'] } } as const;

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (requests.length === 1) {
        yield { type: 'tool_call_start', callId: 'load', name: LOAD_THEME.name };
        yield {
          type: 'tool_call_input_delta',
          callId: 'load',
          partialJson: JSON.stringify(LOAD_THEME.input),
        };
        yield { type: 'tool_call_end', callId: 'load' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 模型这一轮真正**看见**的东西：工具表，以及系统提示词的原文。
 *
 * 两样一起取，但要的是**两者不重叠**：本包一节提示词都不贡献了（那一节 920 字符
 * 逐句都是四件工具描述的同义复述，判据在 `@topos/plugin-app-theme` 的
 * `test/no-prompt-section.test.ts`），因此「有什么可用」只由工具表说。
 *
 * 判据落在 `messages` 里那条 system 上：那是模型真正读到的那一份，
 * 不是我们以为装配出来的那一份。
 */
async function seenByModel(env: Readonly<Record<string, string>> = {}): Promise<{
  readonly tools: readonly string[];
  readonly firstTools: readonly string[];
  readonly system: string;
}> {
  const transport = recordingTransport();
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-theme', 'w1');
      await host.submit('s-theme', '把界面换个颜色', 'workspace-write');
      await new Promise<void>((resolve) => {
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        });
      });
    },
    { transport, env, pluginContributions, pluginCatalog },
  );
  const request = transport.requests[0];
  const system = (request?.messages ?? []).find(
    (message) => (message as { role?: string }).role === 'system',
  );
  return {
    // 加载之后的那一步（关掉外观时加载工具本身不在表上，只有一步）。
    tools: (transport.requests.at(-1)?.tools ?? []).map((tool) => tool.name),
    firstTools: (request?.tools ?? []).map((tool) => tool.name),
    system: JSON.stringify(system ?? {}),
  };
}

/**
 * 持续制造真改动，直到一条独立的 `fs.watch` 确认底层事件已经到达。
 *
 * tick 只是监视器武装前的轮询；判据是文件系统事件，不是等固定时间后断言。
 * 一旦事件到达就停止写入，避免测试探针自己不断重置产线的 quiet gate。
 */
async function changeUntilFilesystemObserved(
  home: string,
  change: (attempt: number) => void,
): Promise<void> {
  let filesystemChanged = false;
  let observer: fs.FSWatcher | undefined;
  const observed = new Promise<void>((resolve) => {
    observer = fs.watch(themesRoot(themesAt(home)), () => {
      filesystemChanged = true;
      resolve();
    });
    observer.unref();
  });
  try {
    for (let attempt = 1; !filesystemChanged; attempt += 1) {
      change(attempt);
      await Promise.race([
        observed,
        new Promise<void>((resolve) => {
          setTimeout(resolve, 25);
        }),
      ]);
    }
    await observed;
  } finally {
    observer?.close();
  }
}

describe('桌面外观工具的接线', () => {
  it('四件套都在模型的工具表里：加载之后的下一步出现，加载之前不占位置', async () => {
    const { tools, firstTools } = await seenByModel();

    expect(firstTools).not.toContain('theme_apply');
    expect(tools).toContain('theme_list');
    expect(tools).toContain('theme_save');
    expect(tools).toContain('theme_apply');
    expect(tools).toContain('theme_typography');
  });

  /**
   * **系统提示词里一个字都不提这四件工具。**
   *
   * 这是这一整刀的判据本身：怎么调归工具描述，系统提示词只留「不知道就会做错事」的
   * 策略。同一句话写在两处，每一轮都付两遍钱——而外观这一块**没有任何一句**是
   * 工具描述说不了的。把那一节加回来，这条就红。
   */
  it('系统提示词里一个字都不提这四件工具——怎么调归工具描述', async () => {
    const { tools, system } = await seenByModel();

    // 防空头支票：工具确实装上了，否则下面那条恒真。
    expect(tools).toContain('theme_apply');
    for (const name of ['theme_list', 'theme_save', 'theme_apply', 'theme_typography']) {
      expect(system).not.toContain(name);
    }
  });

  it('关得掉——不想让模型碰外观的部署拨一下就整块没有了', async () => {
    const { tools } = await seenByModel({ TOPOS_DESKTOP_THEME: '0' });

    expect(tools).not.toContain('theme_apply');
    expect(tools).not.toContain('theme_save');
    expect(tools).not.toContain('theme_list');
    expect(tools).not.toContain('theme_typography');
    expect(tools).not.toContain('load_capability');
  });

  it('与技能安装共存：两类工具走的是两个字段，谁也不许盖掉谁', async () => {
    const { tools } = await seenByModel();

    expect(tools).toContain('skill_install');
    expect(tools).toContain('theme_apply');
  });
});

describe('外观插件后台服务', () => {
  it('用户手动放入主题后，通过通用后台服务向客户端广播刷新', async () => {
    await withHost(
      async (host: ToposHost, home: string) => {
        let appearanceChanged: (() => void) | undefined;
        const changed = new Promise<void>((resolve) => {
          appearanceChanged = resolve;
        });
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'desktop' && envelope.change === 'appearance') {
            appearanceChanged?.();
          }
        });
        try {
          await changeUntilFilesystemObserved(home, (attempt) => {
            writeUserSkin(themesAt(home), {
              ...SKIN,
              id: `watched-${String(attempt)}`,
              name: `监听主题 ${String(attempt)}`,
            });
          });
          await changed;
        } finally {
          stop();
        }
      },
      { pluginContributions, pluginCatalog },
    );
  });

  it('客户端不重连时，停用再启用后的新监视器仍会广播目录变化', async () => {
    await withHost(
      async (host: ToposHost, home: string) => {
        let appearanceChanged: (() => void) | undefined;
        const changed = new Promise<void>((resolve) => {
          appearanceChanged = resolve;
        });
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'desktop' && envelope.change === 'appearance') {
            appearanceChanged?.();
          }
        });
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 'disable-theme',
          method: 'plugin.set-enabled',
          params: { pluginId: '@topos/plugin-app-theme', enabled: false },
        });
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 'enable-theme',
          method: 'plugin.set-enabled',
          params: { pluginId: '@topos/plugin-app-theme', enabled: true },
        });

        try {
          await changeUntilFilesystemObserved(home, (attempt) => {
            writeUserSkin(themesAt(home), {
              ...SKIN,
              id: `re-enabled-${String(attempt)}`,
              name: `Re-enabled ${String(attempt)}`,
            });
          });
          await changed;
        } finally {
          stop();
        }
      },
      { pluginContributions, pluginCatalog },
    );
  });
});

describe('外观插件控制面', () => {
  it('平台只读投影从 manifest 声明的 catalog 聚合主题包', async () => {
    await withHost(
      async (host: ToposHost, home: string) => {
        writeUserSkin(themesAt(home), SKIN);

        const response = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 'appearance-packs',
          method: 'appearance.theme-packs',
        });

        expect('result' in response ? response.result : []).toEqual([SKIN]);
      },
      { pluginContributions, pluginCatalog },
    );
  });

  it('Host 只经 plugin.call 分派，保存、列出、删除与客户端刷新均由插件兑现', async () => {
    await withHost(
      async (host: ToposHost) => {
        const owner = pluginCatalog.find((entry) =>
          entry.manifest.declares.controls.includes('theme.skin.save'),
        );
        if (owner === undefined) {
          throw new Error('主题 control 所有者未进入验收目录。');
        }
        const seen: AgentEnvelope[] = [];
        const stop = host.onEnvelope((envelope) => seen.push(envelope));
        const call = (method: string, params: Record<string, unknown> = {}) =>
          dispatchControl(host, {
            jsonrpc: '2.0',
            id: method,
            method: 'plugin.call',
            params: { pluginId: owner.manifest.id, method, params },
          });

        expect(await call('theme.skin.save', { ...SKIN })).not.toHaveProperty('error');
        const listed = await call('theme.skin.list');
        expect('result' in listed ? listed.result : []).toEqual([SKIN]);
        expect(await call('theme.skin.remove', { id: SKIN.id })).not.toHaveProperty('error');
        const removed = await call('theme.skin.list');
        expect('result' in removed ? removed.result : []).toEqual([]);
        stop();

        expect(seen).toContainEqual({ type: 'desktop', change: 'appearance' });
      },
      { pluginContributions, pluginCatalog },
    );
  });

  it('数 MB 壁纸经通用 control 落盘后逐字节可读回', async () => {
    await withHost(
      async (host: ToposHost, home: string) => {
        const owner = pluginCatalog.find((entry) =>
          entry.manifest.declares.controls.includes('theme.skin.save'),
        );
        if (owner === undefined) {
          throw new Error('主题 control 所有者未进入验收目录。');
        }
        const hero = `data:image/png;base64,${'A'.repeat(3 * 1024 * 1024)}`;
        const response = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 'large-theme',
          method: 'plugin.call',
          params: {
            pluginId: owner.manifest.id,
            method: 'theme.skin.save',
            params: { ...SKIN, id: 'large-theme', hero },
          },
        });

        expect(response).not.toHaveProperty('error');
        expect(readUserSkin(themesAt(home), 'large-theme')?.hero).toBe(hero);
      },
      { pluginContributions, pluginCatalog },
    );
  });
});

const SKIN: StoredSkin = {
  schemaVersion: 1,
  id: 'ocean-night',
  name: '深海',
  origin: 'user',
  appearance: 'dark',
  hero: null,
  colors: { accent: '#4EA8DE', secondary: '#7A86D8', surface: '#101828', text: '#F2F5FA' },
};

/** 按脚本调工具，然后收工。 */
function scriptedTransport(script: readonly { name: string; input: unknown }[]): ModelTransport {
  let step = 0;
  return {
    id: 'theming',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      const call = [LOAD_THEME, ...script][step];
      const id = `c${String(step)}`;
      step += 1;
      yield { type: 'message_start', messageId: id };
      if (call === undefined) {
        yield { type: 'text_delta', text: '改好了' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        yield { type: 'tool_call_start', callId: id, name: call.name };
        yield {
          type: 'tool_call_input_delta',
          callId: id,
          partialJson: JSON.stringify(call.input),
        };
        yield { type: 'tool_call_end', callId: id };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 跑一轮**真的**：真 `defaultDriver`、真工具、真应答通道。模型调那件工具，界面上
 * 弹出那一问，用户点「换」，然后同一条 agent 通道上必须冒出一条 `desktop` 信封。
 *
 * 返回收工时盘上那份外观偏好与这一轮见过的所有信封。判据落在**盘上与信封上**，
 * 不落在工具的返回值——后者在"什么都没写成"的时候也可能长得很像对的。
 */
async function runScripted(options: {
  readonly script: readonly { name: string; input: unknown }[];
  readonly seed?: ((home: string) => void) | undefined;
}): Promise<{
  readonly appearance: ReturnType<typeof readDesktopConfig>['appearance'];
  readonly seen: readonly AgentEnvelope[];
  readonly replayedPresentation: unknown;
  readonly appToolRow: GuiRow | undefined;
  readonly persistedReceipt: ReturnType<typeof toolPresentationReceiptOf>;
}> {
  const seen: AgentEnvelope[] = [];
  let appearance: ReturnType<typeof readDesktopConfig>['appearance'];
  let replayedPresentation: unknown = undefined;
  let appToolRow: GuiRow | undefined;
  let persistedReceipt: ReturnType<typeof toolPresentationReceiptOf> = undefined;
  await withHost(
    async (host: ToposHost, home: string) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-live', 'w1');
      await new Promise<void>((resolve) => {
        // `attach` 当场就补一条 `idle`（会话刚建好）：不等到真跑起来再认这条相位，
        // 用例会在提交之前就收工。
        let running = false;
        const listener = (envelope: AgentEnvelope): void => {
          seen.push(envelope);
          if (envelope.type === 'status' && envelope.phase === 'running') {
            running = true;
          }
          const frame = envelope.type === 'frame' ? envelope.frame : undefined;
          const asked = frame as { kind?: string; id?: string } | undefined;
          if (asked?.kind === 'request' && asked.id !== undefined) {
            const requestId = asked.id;
            /*
             * **不能在这一刻同步回答**：请求帧是先发出来、再挂等待槽的
             * （`run-driver.ts` 里 `emitFrame` 在 `parkInput` 之前）。同步答的话
             * 槽还不存在，`answerRequest` 回 `false`，那个 promise 永远悬着。
             * 真客户端隔着一条 WebSocket，天然不会这么快——这里排到下一个微任务，
             * 而不是靠一个墙钟 sleep 去赌。
             */
            queueMicrotask(() => {
              host.answerRequest('s-live', requestId, {
                type: 'input',
                outcome: 'answered',
                // 与工具那一侧同一个常量：抄一份字面量过去，改名那天这条会在
                // 「用户明明点了同意」的情况下变红。
                choiceId: APP_THEME_CHOICES.yes,
              });
            });
          }
          if (running && envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        };
        const stop = host.onEnvelope(listener);
        // 帧只发给订阅了这条会话的监听器：不 attach 就收不到那一问。
        host.attach(listener, 's-live');
        void host.submit('s-live', '把界面改一下', 'workspace-write');
      });
      appearance = readDesktopConfig(home).appearance;
      const workspace = await host.workspaceOf('w1');
      const records = await openSessionLog({
        store: workspace.events,
        sessionId: 's-live',
      }).records();
      persistedReceipt = records
        .map((record) =>
          record.value.type === 'extension'
            ? toolPresentationReceiptOf(record.value.payload)
            : undefined,
        )
        .find(
          (receipt) =>
            (receipt as { readonly toolName?: string } | undefined)?.toolName ===
            options.script[0]?.name,
        );
      const replayed = replayEvents(records);
      const frames = replayed.map((event, index) => ({
        v: 2 as const,
        vMinor: 35,
        runId: 'replay-app-theme',
        seq: index + 1,
        ts: index + 1,
        kind: 'event' as const,
        event,
      }));
      const transcript = frames.reduce(applyFrame, emptyTranscript());
      const replayedAgain = frames.reduce(applyFrame, transcript);
      appToolRow = replayedAgain.rows.find(
        (row) => row.kind === 'tool' && row.callId === persistedReceipt?.callId,
      );
      replayedPresentation = appToolRow?.uiPresentation;
    },
    {
      transport: scriptedTransport(options.script),
      /*
       * **不再需要预建主题目录了。**
       *
       * 这里曾经摆着一道对策：赶在宿主造出来之前把 `themes/` 建好，否则这一轮里
       * 凭空多一条 `desktop/appearance`——监视器自己 `mkdirSync(root)` 紧接着开流，
       * 而 macOS 的 FSEvents 会把**这个目录刚被创建**投递给随后起来的那条流，
       * 目录里一个字节都没有也照样响一下。
       *
       * 那道对策**靠的是一段墙钟距离**（实测：建于开流前 0ms→20 轮里 17 轮收到
       * 自发事件，5ms→13/20，10ms 起→0/20；而 seed 到开流实测 59～80ms，约六倍余量）。
       * 余量不是不变量：多个重包同时跑覆盖率时它被吃掉，这几条"恰好一条信封"就随机
       * 数出两条。
       *
       * 现在那一下在**实现层**被挡住了：`watchUserSkins` 广播前先比主题清单指纹，
       * 空目录刚建出来指纹与初值相同，于是不广播（见 `desktop-skin-watch.ts`，
       * 以及 `desktop-skin-watch.test.ts` 的「目录内容没变时不广播」那一组）。
       * 判据因此不再是一场赛跑。
       */
      pluginContributions,
      pluginCatalog,
      seed: (home: string) => {
        options.seed?.(home);
      },
    },
  );
  return { appearance, seen, replayedPresentation, persistedReceipt, appToolRow };
}

/**
 * **界面当场变**，这条是验收标准。
 *
 * 少了那一下广播，改完的主题要等到下次重启才看得见，而在那之前屏幕上没有任何东西
 * 说"改成功了"。
 *
 * ## 主题是**铺在盘上**的，不是这一轮里 `theme_save` 出来的
 *
 * 这条曾经是一条真 flaky：脚本原本先调 `theme_save` 再调 `theme_apply`，而
 * `theme_save` 写进的用户层主题目录 **正是宿主自己看着的那个目录**
 * （`desktop-skin-watch.ts`，防抖 150ms）。于是这一轮里有两个都合法的
 * `desktop/appearance` 广播源：`theme_apply` 的 `onApplied`（本条要验的那一个），
 * 和监视器为那次保存补的一发。后者到底落不落进"从挂监听到 idle"这个窗口，取决于
 * 这一轮跑得比 150ms 防抖快还是慢。断言数出几条，其实数的是这场墙钟赛跑谁先到。
 *
 * **监视器为真实改动补的那一发不是缺陷**，它就是监视器的职责（客户端收到任何一条
 * `desktop` 都会连主题清单一起重读，模型刚存下的那套主题正是靠它当场出现在选择器里）。
 * 所以这条用例把主题铺在盘上、不在这一轮里 `theme_save`，让场景里只剩
 * `onApplied` 一个产生源。
 *
 * **而"目录刚被创建"那一发是缺陷**，已经在实现层修掉：`watchUserSkins` 广播前
 * 先比主题清单指纹，清单没变就不广播。这条用例因此不再依赖任何一段墙钟余量
 * ——撤掉从前那道"预建目录"的对策之后它照样绿。
 */
describe('模型换完主题之后，界面当场收到通知', () => {
  it('用户点头之后落盘，并广播一条 desktop 信封', async () => {
    const { appearance, seen, persistedReceipt, replayedPresentation, appToolRow } =
      await runScripted({
        script: [{ name: 'theme_apply', input: { id: SKIN.id } }],
        seed: (home: string) => {
          writeUserSkin(themesAt(home), SKIN);
        },
      });

    expect(appearance?.skinId).toBe('ocean-night');
    expect(persistedReceipt).toMatchObject({
      toolName: 'theme_apply',
      owner: '@topos/plugin-app-theme',
      uiPresentation: replayedPresentation,
    });
    expect(appToolRow).toMatchObject({
      id: expect.stringMatching(/^replay-app-theme::/u),
      kind: 'tool',
      name: 'theme_apply',
      frozen: true,
      uiPresentation: persistedReceipt?.uiPresentation,
    });
    expect(seen.filter((envelope) => envelope.type === 'desktop')).toEqual([
      { type: 'desktop', change: 'appearance' },
    ]);
  });
});

/**
 * **模型真的改得动字体字号。**
 *
 * 这是用户视角那条：一句「把字调大一点」要真的落到盘上、真的通知界面。判据不是
 * 「工具返回了 ok」——那句话在什么都没写成的时候也说得出口——而是
 * **`<home>/desktop/config.json` 里那两项真的变了**。
 *
 * 走的是整条真链路：装配（`run-wiring.ts` 给配置键 + 工具贡献）→ 模型的工具表 →
 * 工具执行 → 那一问 → 用户点头 → 外观端口写盘 → `emitDesktop` 广播。
 * 其中任何一环没接上，这条都红——而在此之前，那一整环里**没有一件工具存在过**：
 * `theme_apply` 只写得了 `skinId` 与 `scheme`。
 */
describe('模型改得动字体与字号', () => {
  it('一句「把字调大」落到盘上，并广播一条 desktop 信封', async () => {
    const { appearance, seen } = await runScripted({
      script: [
        {
          name: 'theme_typography',
          input: { font: 'IBM Plex Sans, system-ui, sans-serif', typeSize: 20 },
        },
      ],
    });

    expect(appearance?.font).toBe('IBM Plex Sans, system-ui, sans-serif');
    expect(appearance?.typeSize).toBe(20);
    expect(seen.filter((envelope) => envelope.type === 'desktop')).toEqual([
      { type: 'desktop', change: 'appearance' },
    ]);
  });

  it('改排版不碰用户选中的主题——那个正交是刻意的', async () => {
    const { appearance } = await runScripted({
      script: [{ name: 'theme_typography', input: { typeSize: 20 } }],
      seed: (home: string) => {
        writeUserSkin(themesAt(home), SKIN);
      },
    });

    expect(appearance?.typeSize).toBe(20);
    expect(appearance?.skinId).toBeUndefined();
  });
});
