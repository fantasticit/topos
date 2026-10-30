/**
 * **端到端：模型画一张图，用户在转录里看得见它。**
 *
 * 这条链跨四段，而中间任何一段掉链子的现象**完全一样**——屏幕上什么都没有，
 * 且没有任何一处报错：
 *
 *  1. 组合根把事件出口递进本包的工具贡献（`imageGenerationToolExtension` 读 `config.events`）；
 *  2. 工具在**字节真的落盘之后**发那条扩展事件（`generate.ts` 的 `land`）；
 *  3. core 不解释它，原样收进 `$unknown` 逃生舱（`extensionEventType` 的裁决）；
 *  4. 它经真编解码器过一趟线，对端仍拿得到那份呈现描述（`display`）。
 *
 * 逐段各自都有用例（`generate-display.test.ts` / `wiring.test.ts` /
 * `topos-core/test/protocol/presentation.test.ts`），但**只有逐段用例的话，链条断在
 * 接缝上没人知道**——每一段自己都是绿的。这一条钉的就是接缝：一次真装配、一次真运行、
 * 模型真的调了那件工具。
 *
 * 替身只有传输层（不联网）、沙箱与子进程运行器（要起进程且各平台行为不同），
 * 以及 `ImageGenerationPort.generate`（那是本包刻意不认识的那一半：出网）。
 * **工具面、边界判定、事件出口、协议编解码全部是真的。**
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  PROTOCOL_MINOR_VERSION,
  PROTOCOL_VERSION,
  decodeFrame,
  encodeFrame,
  isUnknownAgentEvent,
  type AgentEvent,
  type EventFrame,
} from '@topos/core/protocol';
import { replayEvents } from '@topos/core';
import { PRESENTATION_FIELD } from '@topos/core/extension';
import { makeAgentFixture, textStep, toolStep, userInput } from '@topos/core/testing';
import type { PluginResolvedModelBinding } from '@topos/plugin-node-api';

import { IMAGE_GENERATED_EVENT_TYPE } from '@/events.js';
import { imageGenerationToolExtension } from '@/runtime.js';
import type { ImageBytes } from '@/types.js';

import type { AgentFixture } from '@topos/core/testing';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
  vi.unstubAllGlobals();
});

/** WebP：前 4 字节 `RIFF`，偏移 8 处是 `WEBP`。**刻意与模型给的扩展名不一致。** */
const WEBP: ImageBytes = {
  bytes: new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x2a,
  ]),
  mediaType: 'image/webp',
};

const PROMPT = '一只坐在窗台上的橘猫，逆光，胶片颗粒';

const BINDING: PluginResolvedModelBinding = {
  profile: {
    id: 'image-model',
    channelId: 'image-channel',
    displayName: 'Image model',
    baseUrl: 'http://127.0.0.1:4010/v1',
    remoteModelId: 'image-model',
    auth: 'bearer',
    purpose: 'image-generation',
    inputModalities: ['text'],
    outputModalities: ['image'],
    defaults: { purpose: 'image-generation' },
    fillUsage: [],
  },
  apiKey: 'secret',
};

/** 模型这一轮做的事：调一次生图，然后收尾。 */
const SCRIPT = [
  toolStep([
    { callId: 'c1', name: 'image_generate', input: { prompt: PROMPT, path: 'out/cat.png' } },
  ]),
  textStep('画好了，落在 out/cat.webp。'),
];

/** 把一条 agent 事件真的过一趟线，拿回**对端看到的**那个载荷。 */
function overTheWire(event: AgentEvent): Record<string, unknown> {
  const frame: EventFrame = {
    v: PROTOCOL_VERSION,
    vMinor: PROTOCOL_MINOR_VERSION,
    runId: 'r1',
    seq: 1,
    ts: 1_700_000_000_000,
    kind: 'event',
    event,
  };
  const decoded = decodeFrame(encodeFrame(frame));
  if (!decoded.ok || decoded.frame.kind !== 'event') {
    throw new Error(`这一帧应当解得出来：${decoded.ok ? '不是事件帧' : decoded.error.message}`);
  }
  const back = decoded.frame.event;
  if (!isUnknownAgentEvent(back)) {
    throw new Error('扩展事件在对端应当落进 `$unknown` 逃生舱');
  }
  return back.payload as Record<string, unknown>;
}

/** 跑一次真运行，交出宿主收到的全部事件。`port` 缺省即端口给得出图。 */
async function runOnce(options: { readonly wireEvents?: boolean } = {}): Promise<AgentFixture> {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({ data: [{ b64_json: Buffer.from(WEBP.bytes).toString('base64') }] }),
        ),
    ),
  );
  const made = await makeAgentFixture({ attempts: SCRIPT });
  fixture = made;
  const agent = made.agent({
    toolExtensions: [imageGenerationToolExtension(BINDING)],
    // 事件出口断掉那一条要的正是"组合根没给"，因此只有它显式抹掉 `events`。
    ...(options.wireEvents === false ? { events: undefined } : {}),
  });
  await agent.start({ input: userInput('画一只橘猫') });
  return made;
}

function visionEventOf(events: readonly AgentEvent[]): AgentEvent {
  const one = events.find(
    (event) => isUnknownAgentEvent(event) && event.unknownType === IMAGE_GENERATED_EVENT_TYPE,
  );
  if (one === undefined) {
    throw new Error(
      `宿主没有收到 ${IMAGE_GENERATED_EVENT_TYPE}；收到的是：${events.map((e) => e.type).join(', ')}`,
    );
  }
  return one;
}

describe('模型画完图，转录里看得见那张图', () => {
  it('一次真运行之后，宿主收到的那条事件带着指向真文件的呈现描述', async () => {
    const made = await runOnce();

    /*
     * 三件事一起断，因为它们是同一句话的三半：**盘上真有那个文件**、
     * **卡上说的落点就是它**、**这份描述过得了线**。
     * 只断事件的话，一张指向不存在文件的卡照样绿——而那正是用户会照着去点的那种。
     */
    const payload = overTheWire(visionEventOf(made.events));
    const display = payload[PRESENTATION_FIELD] as Record<string, unknown>;
    const blocks = display.blocks as readonly Record<string, unknown>[];
    const rows = (blocks.find((block) => block.kind === 'fields')?.fields ?? []) as readonly {
      key: string;
      value: unknown;
    }[];
    const landed = Object.fromEntries(rows.map((row) => [row.key, row.value]));

    // 扩展名按实际字节校正过：模型说 `.png`，端点回的是 WebP。
    expect(readWorkspaceFile(made, 'out/cat.webp')).toEqual(WEBP.bytes);
    expect(landed).toMatchObject({ 落点: 'out/cat.webp', 格式: 'image/webp' });
    expect(String(display.title)).toContain('out/cat.webp');
    expect(fs.existsSync(path.join(made.workspaceRoot, String(landed.落点)))).toBe(true);
  });

  it('整段提示词在卡上，用户不必去问模型这张图画的是什么', async () => {
    const made = await runOnce();

    const payload = overTheWire(visionEventOf(made.events));
    const display = payload[PRESENTATION_FIELD] as Record<string, unknown>;
    const blocks = display.blocks as readonly Record<string, unknown>[];

    expect(blocks.find((block) => block.kind === 'text')?.text).toBe(PROMPT);
  });

  it('结果卡写进会话日志：重开会话时由日志回放出同一张卡', async () => {
    const made = await runOnce();

    const replayed = replayEvents(await made.session.log.records()).find(
      (event) => isUnknownAgentEvent(event) && event.unknownType === IMAGE_GENERATED_EVENT_TYPE,
    );
    const payload =
      replayed !== undefined && isUnknownAgentEvent(replayed)
        ? (replayed.payload as Record<string, unknown>)
        : {};
    const display = payload[PRESENTATION_FIELD] as Record<string, unknown> | undefined;

    expect(String(display?.title)).toContain('out/cat.webp');
  });

  it('组合根没给事件出口时照样落盘——「没人看」与「工具炸了」必须分得开', async () => {
    const made = await runOnce({ wireEvents: false });

    expect(readWorkspaceFile(made, 'out/cat.webp')).toEqual(WEBP.bytes);
    expect(made.events).toEqual([]);
  });
});

/** 读回工作区里的一个文件；不存在即 `undefined`。 */
function readWorkspaceFile(made: AgentFixture, relative: string): Uint8Array | undefined {
  const at = path.join(made.workspaceRoot, relative);
  return fs.existsSync(at) ? new Uint8Array(fs.readFileSync(at)) : undefined;
}
