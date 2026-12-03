/**
 * **接线**：视觉这一块要从组合根一路走到模型看得见的地方。
 *
 * 两件事缺一不可——配置口袋（`VISION_CONFIG_KEY` 里那个端口）与工具贡献。只做一件的
 * 失败形态**两个方向都不响**：键给了、贡献没给 → 一件工具都没有；贡献给了、键没给 →
 * 插件拿不到端口返回空表，同样什么都没发生。
 *
 * 判据因此落在**传输层收到的那一次请求**上：工具表里到底有没有那件工具。
 * 断两个 `*ToolExtension()` 的返回值不作数——那只能证明那两个函数是对的。
 *
 * ## 从前这里还断「系统提示词里有那一节」，现在断的是**反面**
 *
 * 两个包一节提示词都不贡献了（从前那两节逐句都是两件工具描述的同义复述，
 * 判据在那个包的 `test/no-prompt-section.test.ts`）。于是这里的判据翻了个面，
 * 而**新的这一面更强**：模型手上有那件工具，而系统提示词里一个字都不提它——
 * 「有什么可用」由工具表说，提示词不重复第二遍。
 *
 * ## 看图与生图是**两格**，因此这里有四种组合，不是两种
 *
 * 「能识图的模型一般也能生图」不成立：Claude 全系不生图；GPT-4o 看得了图，生图要
 * `gpt-image-1` 走另一个端点。用户只配了看图时装上 `image_generate`，模型会拿着一条
 * 问了必然失败的路反复重试直到把步数耗光——**本轮真实发生过**（用户实测「十四次调用」
 * 那一回）。所以「配了图像理解没配图像生成」这条与「整块不装」同样重要。
 *
 * **拆包之后它还多守一个形态**：两件工具现在由两个包、两行接线各自装出来，漏掉其中
 * 一行的现象是模型手里少一件工具而一处都不报错。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { PRESENTATION_FIELD } from '@topos/core/extension';
import {
  IMAGE_GENERATED_EVENT_TYPE,
  IMAGE_GENERATION_MODEL_SLOT,
} from '@topos/plugin-image-generation';
import { IMAGE_UNDERSTANDING_MODEL_SLOT } from '@topos/plugin-image-understanding';
import { WIKI_IMAGE_NOT_UNDERSTOOD_NOTE, WIKI_IMAGE_UNDERSTOOD_NOTE } from '@topos/plugin-wiki';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { ToposHost } from '@/host.js';
import { submitFrom } from '@/session-submit-rpc.js';
import { writeDisabledCapabilities } from '@/capability-state.js';
import { assignModel, openWorkspace, provisionModel, withHost } from '@host-test/support.js';
import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';
import { modelSecretLeaksOf, spyOnSharedExtensions } from '../fixtures/model-secret-probe.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 两件工具的名字。**系统提示词里一个都不该出现**——它们只活在工具表上。 */
const VISION_TOOL = 'image_describe';
const IMAGE_GEN_TOOL = 'image_generate';

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set([
      '@topos/plugin-image-understanding',
      '@topos/plugin-image-generation',
      '@topos/plugin-wiki',
    ]),
  );
});

afterAll(async () => {
  await plugins.dispose();
});

/** 用户在「插件」页上为哪几块指派了模型。**两块互不蕴含**，所以是两个布尔。 */
interface Configured {
  readonly vision?: boolean;
  readonly imageGen?: boolean;
  readonly disabled?: readonly string[];
  readonly attachment?: 'native' | 'fallback';
}

/** 一个不联网的端点：说一句话就收工，并把收到的请求留下来。 */
function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 等这条会话的相位落回 `idle`。 */
async function untilIdle(host: ToposHost, sessionId: string): Promise<void> {
  await new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      if (
        envelope.type === 'status' &&
        envelope.sessionId === sessionId &&
        envelope.phase === 'idle'
      ) {
        stop();
        resolve();
      }
    });
  });
}

/** 起一次真运行并等它落回 idle，交出模型收到的那一次请求。 */
async function requestSeenByModel(configured: Configured): Promise<TransportRequest | undefined> {
  const transport = recordingTransport();
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      if (configured.attachment !== undefined) {
        await host.upsertModel(
          {
            id: 'visual',
            channelId: 'legacy-p1',
            displayName: '图片模型',
            remoteModelId: 'visual',
            purpose: 'chat',
            inputModalities: ['text', 'image'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            fillUsage: [],
          },
          undefined,
        );
      }
      // 走的是 `plugin.set-model` 那条 RPC 底下的同一个函数，
      // 不是自己往盘上写——写盘的形状对不对本身就是这条链的一段。
      if (configured.vision === true) {
        await assignModel(
          host,
          IMAGE_UNDERSTANDING_MODEL_SLOT.key,
          configured.attachment === undefined ? 'p1' : 'visual',
        );
      }
      if (configured.imageGen === true) {
        await assignModel(host, IMAGE_GENERATION_MODEL_SLOT.key, 'p1');
      }
      if (configured.disabled !== undefined) {
        await writeDisabledCapabilities(host.process.docs, new Set(configured.disabled));
      }
      await openWorkspace(host);
      await host.createSession('s-vision', 'w1');
      const idle = untilIdle(host, 's-vision');
      if (configured.attachment === undefined) {
        await host.submit('s-vision', '看看这张图', 'workspace-write');
      } else {
        const root = (await host.workspaceOf('w1')).scope.root;
        const upload = path.join(root, 'uploads');
        fs.mkdirSync(upload, { recursive: true });
        fs.writeFileSync(path.join(upload, 'shot.png'), TEST_PNG);
        await submitFrom(
          host,
          {
            sessionId: 's-vision',
            text: '看看 uploads/shot.png',
            modelProfileId: configured.attachment === 'native' ? 'visual' : 'p1',
            imageAttachmentPaths: ['uploads/shot.png'],
          },
          'workspace-write',
        );
      }
      await idle;
    },
    {
      transport,
      pluginContributions: plugins.host.registry,
      pluginCatalog: plugins.host.catalog,
    },
  );
  return transport.requests[0];
}

function toolNames(request: TransportRequest | undefined): readonly string[] {
  return (request?.tools ?? []).map((tool) => tool.name);
}

function systemText(request: TransportRequest | undefined): string {
  return JSON.stringify(request?.messages.find((message) => message.role === 'system') ?? {});
}

const TEST_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

describe('指定了视觉档案的机器', () => {
  it('多模态主模型使用原图，工具表不重复装配备用路径', async () => {
    const request = await requestSeenByModel({ vision: true, attachment: 'native' });
    expect(Object.values(request?.inlineMedia ?? {})).toEqual([
      { mediaType: 'image/png', base64: TEST_PNG.toString('base64') },
    ]);
    expect(toolNames(request)).not.toContain(VISION_TOOL);
  });

  it('纯文本主模型使用已绑定的图片工具处理文件引用', async () => {
    const request = await requestSeenByModel({ vision: true, attachment: 'fallback' });
    expect(request).toBeDefined();
    expect(toolNames(request)).toContain(VISION_TOOL);
    expect(request?.inlineMedia).toBeUndefined();
    expect(JSON.stringify(request?.messages)).toContain('uploads/shot.png');
  });

  it('工具表里有 image_describe，而系统提示词里一个字都不提它', async () => {
    const request = await requestSeenByModel({ vision: true });

    expect(toolNames(request)).toContain(VISION_TOOL);
    expect(systemText(request)).not.toContain(VISION_TOOL);
  });

  /**
   * **配了视觉不等于配了生图。** 这一条守的是那次「十四次调用」：装上一条问了必然
   * 失败的 `image_generate`，模型不会停下来问，它会改描述再试、再试、再试。
   */
  it('没配生图时，工具表里没有 image_generate，提示词里也从没提过它', async () => {
    const request = await requestSeenByModel({ vision: true });

    expect(toolNames(request)).not.toContain(IMAGE_GEN_TOOL);
    expect(systemText(request)).not.toContain(IMAGE_GEN_TOOL);
  });

  /**
   * **这一条从前是红的，破它的是外观那一节。**
   *
   * `prompts/58-app-theme.md` 曾无条件写着「想要一张现成没有的图，先用 `image_generate`
   * 画一张」，而那一节只跟着 `appTheme` 标志走、与生图配没配无关——于是没配生图的机器上
   * 模型被教了一件它手上没有的工具。那一节整节已经删掉（它逐句都是四件主题工具描述的
   * 同义复述），因此上面那条 `not.toContain(IMAGE_GEN_TOOL)` 现在是**全局**成立的：
   * 系统提示词里没有任何一处点名别的插件的工具。
   */
});

describe('指定了生图档案的机器', () => {
  it('工具表里有 image_generate，而系统提示词里一个字都不提它', async () => {
    const request = await requestSeenByModel({ imageGen: true });

    expect(toolNames(request)).toContain(IMAGE_GEN_TOOL);
    expect(systemText(request)).not.toContain(IMAGE_GEN_TOOL);
  });

  it('能力块停用后即使绑定仍在，插件也解析不到该槽', async () => {
    const request = await requestSeenByModel({
      imageGen: true,
      disabled: ['image-generation'],
    });

    expect(toolNames(request)).not.toContain(IMAGE_GEN_TOOL);
  });

  /**
   * 反过来那一半同样要守：**只配生图不会顺手把看图也装上**。两格是两次不同的授权，
   * 而"把哪张截图发给谁"是用户要点头的事。
   */
  it('只配了生图就没有 image_describe，提示词里也从没提过它', async () => {
    const request = await requestSeenByModel({ imageGen: true });

    expect(toolNames(request)).not.toContain(VISION_TOOL);
    expect(systemText(request)).not.toContain(VISION_TOOL);
  });
});

describe('两格都没指定的机器', () => {
  /**
   * **整块不装，而不是崩**。这是能力块降级形态的那条样板（`preview.seam`）要求的：
   * 摘掉一块得到的必须是一个明确的可用状态。
   */
  it('一件视觉工具都没有，提示词里一个字都不提看图', async () => {
    const request = await requestSeenByModel({});

    expect(toolNames(request).filter((name) => name.startsWith('image_'))).toEqual([]);
    // 整轮照常跑完（拿得到请求），不是装配崩了。
    expect(systemText(request)).not.toContain(VISION_TOOL);
  });
});

/**
 * **共享配置口袋不是权限边界，因此里面一把密钥都不许有。**
 *
 * 同进程插件的工具扩展都拿到同一份 `AgentConfig.extensions`。从前那里有一个
 * `resolve(槽键) → { profile, apiKey }`，且「哪些槽进它」是用「全部已启用槽减去声明了
 * owner-bound 贡献的槽」算的——图像理解恰好没登记 owner-bound 贡献，于是它的明文
 * apiKey 静默落进了任何插件都摸得到的口袋。这里以图像生成插件的身份去摸图像理解的槽。
 */
describe('别的插件经共享配置拿不到图像理解的模型密钥', () => {
  it('两块都绑定时，共享口袋里任何数据与函数都交不出明文 apiKey，而识图工具仍在', async () => {
    const spy = spyOnSharedExtensions(plugins.host.registry, '@topos/plugin-image-generation');
    try {
      const request = await requestSeenByModel({ vision: true, imageGen: true });

      expect(toolNames(request)).toContain(VISION_TOOL);
      expect(spy.seen.length).toBeGreaterThan(0);
      for (const extensions of spy.seen) {
        expect(
          await modelSecretLeaksOf(
            extensions,
            [IMAGE_UNDERSTANDING_MODEL_SLOT.key, IMAGE_GENERATION_MODEL_SLOT.key],
            'secret-key',
          ),
        ).toEqual([]);
      }
    } finally {
      spy.revoke();
    }
  });
});

function wikiImageTurn(callId: string, name: string, input: unknown): readonly ModelStreamChunk[] {
  return [
    { type: 'message_start', messageId: `m-${callId}` },
    { type: 'tool_call_start', callId, name },
    { type: 'tool_call_input_delta', callId, partialJson: JSON.stringify(input) },
    { type: 'tool_call_end', callId },
    { type: 'stop', reason: 'tool_use' },
    { type: 'usage', usage: USAGE },
  ];
}

/** 让知识库真的建库、收图，留下模型下一轮看到的工具结果。 */
function wikiImageModel(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  let turn = 0;
  return {
    id: 'wiki-image',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      turn += 1;
      let chunks: readonly ModelStreamChunk[];
      if (turn === 1) {
        // 知识库这一组是延迟加载的：先加载，`wiki_*` 从下一步起才在表上。
        chunks = wikiImageTurn('load', 'load_capability', { names: ['wiki'] });
      } else if (turn === 2) {
        chunks = wikiImageTurn('wiki-init', 'wiki_init', {});
      } else if (turn === 3) {
        chunks = wikiImageTurn('wiki-ingest', 'wiki_ingest', {
          title: '架构图',
          path: 'input.png',
        });
      } else {
        chunks = [
          { type: 'message_start', messageId: 'm-wiki-done' },
          { type: 'text_delta', text: '已收录。' },
          { type: 'stop', reason: 'end_turn' },
          { type: 'usage', usage: USAGE },
        ];
      }
      for (const chunk of chunks) {
        yield chunk;
      }
    },
  };
}

async function wikiImageResult(vision: boolean): Promise<string> {
  const transport = wikiImageModel();
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      if (vision) {
        await assignModel(host, IMAGE_UNDERSTANDING_MODEL_SLOT.key, 'p1');
      }
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      fs.writeFileSync(path.join(root, 'input.png'), PNG_BYTES);
      await host.createSession('s-wiki-image', 'w1');
      await host.submit('s-wiki-image', '把这张架构图收进知识库', 'workspace-write');
      await untilIdle(host, 's-wiki-image');
    },
    {
      transport,
      pluginContributions: plugins.host.registry,
      pluginCatalog: plugins.host.catalog,
    },
  );
  return JSON.stringify(transport.requests);
}

describe('知识库经通用扩展槽读取图像理解提供方', () => {
  it('提供方模型已绑定时，知识库如实提示可另行读取图片', async () => {
    const result = await wikiImageResult(true);

    expect(result).toContain(WIKI_IMAGE_UNDERSTOOD_NOTE);
    expect(result).not.toContain(WIKI_IMAGE_NOT_UNDERSTOOD_NOTE);
  });

  it('同一提供方未绑定模型时，知识库明确降级', async () => {
    const result = await wikiImageResult(false);

    expect(result).toContain(WIKI_IMAGE_NOT_UNDERSTOOD_NOTE);
  });
});

/*
 * ============================================================================
 * 真机形态的一条：**用户在设置里指定了生图档案 → 模型调 `image_generate` →
 * 图真的落盘 → 转录里那张卡真的发出来了。**
 *
 * 这条链跨五段，而中间任何一段掉链子的现象**完全一样**：屏幕上什么都没有，盘上什么
 * 都没有，且没有任何一处报错。
 *
 *  1. 用户指定的那格档案（`config.json` 的 `models.imageGenId`）；
 *  2. 平台注入通用模型绑定资源，插件自己的协议适配器据此造出外发；
 *  3. 端口有 `generate` → 插件装出 `image_generate` 并声明那节提示词；
 *  4. 工具过完写入闸，把**按字节认出来的格式**写进工作区；
 *  5. 那条扩展事件经宿主的帧管道走到界面。
 *
 * 逐段各自都有用例，但**只有逐段用例的话，链条断在接缝上没人知道**——每一段自己都是
 * 绿的。这里唯一的替身是**网络**（`fetch`）与模型传输层：出网与联网端点是本机跑不了
 * 的两样，其余（模型档案的读写、端口构造、装配、边界判定、落盘、帧管道）全是真的。
 * ============================================================================
 */

/** PNG 文件头。**刻意与模型给的扩展名不一致**：模型说 `.jpg`，端点回的是 PNG。 */
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const DRAW_PROMPT = '一只坐在窗台上的橘猫，逆光，胶片颗粒';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 一个只认 `/images/generations` 的假端点，把请求留下来。 */
function stubImageEndpoint(): { readonly urls: string[] } {
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(String(url));
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          // 有的端点只给带媒体类型前缀的 Base64，URL 是空；字节仍须按真实格式落盘。
          data: [
            {
              url: null,
              b64_json: `data:image/jpeg;base64,${Buffer.from(PNG_BYTES).toString('base64')}`,
            },
          ],
        }),
    } as unknown as Response;
  });
  return { urls };
}

/** 模型这一轮做的事：调一次生图，然后收尾。 */
function drawsThenStops(): ModelTransport {
  let turn = 0;
  return {
    id: 'draws',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(turn)}` };
      if (turn === 1) {
        yield { type: 'tool_call_start', callId: 'c1', name: 'image_generate' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'c1',
          partialJson: JSON.stringify({ prompt: DRAW_PROMPT, path: 'out/cat.jpg' }),
        };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '画好了。' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

interface DrawnRun {
  readonly cards: readonly Record<string, unknown>[];
  readonly onDisk: Readonly<Record<string, Uint8Array>>;
  readonly urls: readonly string[];
}

/** 跑一次真运行：指定生图档案 → 模型调一次 `image_generate` → 收工。 */
async function drawOnce(): Promise<DrawnRun> {
  const endpoint = stubImageEndpoint();
  const cards: Record<string, unknown>[] = [];
  const onDisk: Record<string, Uint8Array> = {};
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await assignModel(host, IMAGE_GENERATION_MODEL_SLOT.key, 'p1');
      await openWorkspace(host);
      await host.createSession('s-draw', 'w1');
      /*
       * **帧只发给 `attach` 过这条会话的监听器**（`host.attach`），`onEnvelope` 单独
       * 用只收得到状态与广播。这一条不是测试技巧：界面上"点开一条会话"走的就是它，
       * 漏掉它的现象与卡根本没发出来一模一样——两者第一版真的分不出来。
       */
      const listener = (envelope: Parameters<Parameters<ToposHost['onEnvelope']>[0]>[0]): void => {
        if (envelope.type !== 'frame') {
          return;
        }
        const frame = envelope.frame as { kind?: string; event?: Record<string, unknown> };
        /*
         * **按它自己声明的类型找，不按逃生舱那个壳找。**
         *
         * 这里从前认的是 `event.unknownType === ...`，也就是**逃生舱形态**——而那是
         * 一个缺陷：插件事件本该在出口处换回自己的线上形状（`envelope.ts` 的
         * `wireEnvelope`），带着壳出去的后果是对端解码时再包一层，界面画出
         * 「⚠ $unknown $unknown」。这条用例当时把那个形态一起钉住了，于是它既证明
         * 不了卡片发得对，还会在真正修好的那天变红。
         */
        const event = frame.event;
        if (frame.kind === 'event' && event?.type === IMAGE_GENERATED_EVENT_TYPE) {
          cards.push(event);
        }
      };
      host.onEnvelope(listener);
      host.attach(listener, 's-draw', 0);
      await host.submit('s-draw', '画一只橘猫', 'workspace-write');
      await untilIdle(host, 's-draw');
      // 工作区根要在宿主拆掉之前读：`withHost` 收场时会把整个家目录删掉。
      const root = (await host.workspaceOf('w1')).scope.root;
      for (const name of ['out/cat.png', 'out/cat.jpg']) {
        const at = path.join(root, name);
        if (fs.existsSync(at)) {
          onDisk[name] = new Uint8Array(fs.readFileSync(at));
        }
      }
    },
    {
      transport: drawsThenStops(),
      pluginContributions: plugins.host.registry,
      pluginCatalog: plugins.host.catalog,
    },
  );
  return { cards, onDisk, urls: endpoint.urls };
}

describe('真机形态：用户配好生图，模型画一张，转录里看得见', () => {
  it('图真的落在盘上，扩展名按实际字节校正，走的是那个档案的生图端点', async () => {
    const run = await drawOnce();

    // 端点形状由用户配的那个模型定（`demo` 不在 chat 出图那张表里 → 专用端点）。
    expect(run.urls).toEqual(['http://127.0.0.1:9/images/generations']);
    // 模型说 `.jpg`，端点自报 jpeg，而字节是 PNG——盘上那份必须叫 `.png`。
    expect(Object.keys(run.onDisk)).toEqual(['out/cat.png']);
    expect(run.onDisk['out/cat.png']).toEqual(PNG_BYTES);
  });

  it('转录里那张卡真的发出来了，指的是盘上那个真路径', async () => {
    const run = await drawOnce();

    expect(run.cards).toHaveLength(1);
    // 呈现描述在**顶层**：线上形状就是插件自己造的那个对象，没有第二层壳。
    const payload = run.cards[0] as Record<string, unknown>;
    const display = payload[PRESENTATION_FIELD] as Record<string, unknown>;
    const blocks = display.blocks as readonly Record<string, unknown>[];
    const rows = (blocks.find((block) => block.kind === 'fields')?.fields ?? []) as readonly {
      key: string;
      value: unknown;
    }[];

    expect(Object.fromEntries(rows.map((row) => [row.key, row.value]))).toMatchObject({
      落点: 'out/cat.png',
      格式: 'image/png',
    });
    // 整段描述在卡上：用户不必再去问模型这张图画的是什么。
    expect(blocks.find((block) => block.kind === 'text')?.text).toBe(DRAW_PROMPT);
  });
});
