/**
 * **接线**：视觉这一块要从组合根一路走到模型看得见的地方。
 *
 * 四件事缺一不可——配置口袋（`VISION_CONFIG_KEY` 里那个端口）、工具贡献、提示词目录、
 * 提示词标志。做了三件的失败形态各不相同，而只有一件是响的：
 *
 *  - 目录加了、标志没声明 → `UNKNOWN_FLAG`，整份系统提示词当场装不出来。**响的**。
 *  - 标志声明了、目录没加 → 那一节压根不在装配面里。`test/prompt-dirs.test.ts` 守它。
 *  - 键给了、工具贡献没给 → 提示词教模型用 `image_describe`，工具表里没有。**不响**。
 *  - 工具贡献给了、键没给 → 一件工具都装不出来（插件那边拿不到端口即返回空表），
 *    而提示词标志同样落到假，于是"什么都没发生"。**同样不响**。
 *
 * 判据因此落在**传输层收到的那一次请求**上：工具表里有 `image_describe`，系统消息
 * 正文里有那一节的话。断 `HOST_PROMPT_DIRS` 或断 `visionPromptFlags` 的返回值都不作数
 * ——那只能证明那个函数是对的。
 *
 * ## 看图与生图是**两格**，因此这里有四种组合，不是两种
 *
 * 「能识图的模型一般也能生图」不成立：Claude 全系不生图；GPT-4o 看得了图，生图要
 * `gpt-image-1` 走另一个端点。用户只配了看图时装上 `image_generate`，模型会拿着一条
 * 问了必然失败的路反复重试直到把步数耗光——**本轮真实发生过**（用户实测「十四次调用」
 * 那一回）。所以「配了视觉没配生图」这条与「整块不装」同样重要。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { PRESENTATION_FIELD } from '@topos/core/extension';
import { VISION_IMAGE_EVENT_TYPE } from '@topos/plugin-vision';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { ToposHost } from '@/host.js';
import { setImageGenModel, setVisionModel } from '@/vision.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** `54-vision.md` 与 `55-image-gen.md` 正文里各一句，模型真看得到的那一层。 */
const VISION_SECTION_LINE = '你自己看不到图片';
const IMAGE_GEN_SECTION_LINE = '按你的描述画一张图';

/** 用户在设置 → 模型里指定了哪几格。**两格互不蕴含**，所以是两个布尔。 */
interface Configured {
  readonly vision?: boolean;
  readonly imageGen?: boolean;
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
      // 走的是 `model.set-vision` / `model.set-image-gen` 那两条 RPC 底下的同一个函数，
      // 不是自己往盘上写——写盘的形状对不对本身就是这条链的一段。
      if (configured.vision === true) {
        await setVisionModel(host.process.docs, 'p1');
      }
      if (configured.imageGen === true) {
        await setImageGenModel(host.process.docs, 'p1');
      }
      await openWorkspace(host);
      await host.createSession('s-vision', 'w1');
      await host.submit('s-vision', '看看这张图', 'workspace-write');
      await untilIdle(host, 's-vision');
    },
    { transport },
  );
  return transport.requests[0];
}

function toolNames(request: TransportRequest | undefined): readonly string[] {
  return (request?.tools ?? []).map((tool) => tool.name);
}

function systemText(request: TransportRequest | undefined): string {
  return JSON.stringify(request?.messages.find((message) => message.role === 'system') ?? {});
}

describe('指定了视觉档案的机器', () => {
  it('工具表里有 image_describe，系统提示词里有看图那一节', async () => {
    const request = await requestSeenByModel({ vision: true });

    expect(toolNames(request)).toContain('image_describe');
    expect(systemText(request)).toContain(VISION_SECTION_LINE);
  });

  /**
   * **配了视觉不等于配了生图。** 这一条守的是那次「十四次调用」：装上一条问了必然
   * 失败的 `image_generate`，模型不会停下来问，它会改描述再试、再试、再试。
   */
  it('没配生图时，工具表里没有 image_generate，生图那一节也不在提示词里', async () => {
    const request = await requestSeenByModel({ vision: true });

    expect(toolNames(request)).not.toContain('image_generate');
    expect(systemText(request)).not.toContain(IMAGE_GEN_SECTION_LINE);
  });

  /**
   * **这一条今天是红的，因此它不在这里。**
   *
   * 「提示词里一个字都不提生图」这个更强的判据（`not.toContain('image_generate')`）
   * 在本机上不成立，而破它的**不是**视觉这一块：`@topos/plugin-app-theme` 的
   * `prompts/58-app-theme.md:19` 无条件写着「想要一张现成没有的图，先用
   * `image_generate` 画一张」。那一节只跟着 `appTheme` 标志走，与生图配没配无关。
   *
   * 于是没配生图的机器上，模型被教了一件它没有的工具——正是这一整刀要消灭的形态。
   * 修法是一行（那句话跟着 `imageGen` 标志走，或者整句去掉），但那个包本轮由另一位
   * 交付且明确不许动，所以这里如实记下：**口子在，不是这一侧的**。
   */
});

describe('指定了生图档案的机器', () => {
  it('工具表里有 image_generate，系统提示词里有生图那一节', async () => {
    const request = await requestSeenByModel({ imageGen: true });

    expect(toolNames(request)).toContain('image_generate');
    expect(systemText(request)).toContain(IMAGE_GEN_SECTION_LINE);
  });

  /**
   * 反过来那一半同样要守：**只配生图不会顺手把看图也装上**。两格是两次不同的授权，
   * 而"把哪张截图发给谁"是用户要点头的事。
   */
  it('只配了生图就没有 image_describe，看图那一节也不在', async () => {
    const request = await requestSeenByModel({ imageGen: true });

    expect(toolNames(request)).not.toContain('image_describe');
    expect(systemText(request)).not.toContain(VISION_SECTION_LINE);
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
    expect(systemText(request)).not.toContain(VISION_SECTION_LINE);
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
 *  2. 组合根据它造端口（core 的 `visionPortOf`，带出网与端点形状）；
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
          // 端点自报 jpeg，字节却是 PNG——媒体类型按字节认，这一条守的就是它。
          data: [{ b64_json: Buffer.from(PNG_BYTES).toString('base64'), mime_type: 'image/jpeg' }],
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
      await setImageGenModel(host.process.docs, 'p1');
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
        if (frame.kind === 'event' && frame.event?.unknownType === VISION_IMAGE_EVENT_TYPE) {
          cards.push(frame.event);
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
    { transport: drawsThenStops() },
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
    const payload = run.cards[0]?.payload as Record<string, unknown>;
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
