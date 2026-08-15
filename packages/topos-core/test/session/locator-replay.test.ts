/**
 * tasks 2.1–2.3：溢出的定位符必须记进会话日志的**结构化字段**，重放能机械枚举。
 *
 * 本文件守的是一条很容易被"看起来能用"糊弄过去的性质：正文里那句
 * `[完整输出共 N 字节，locator=…]` 也能让人肉眼看到定位符，于是「重放能枚举出定位符」
 * 似乎已经成立了。它不成立——靠解析正文意味着：
 *
 *  - 改一次措辞（换个语言、加个前缀、把字节数挪个位置）枚举就当场失效，
 *    **而不会有任何东西报错**；正文是给模型看的自由文本，本就允许变。
 *  - 工具自己的输出里恰好出现一句同样格式的文字，就会被当成真定位符。
 *
 * 所以这里有两条对照用例：**结构化字段有、正文里放诱饵** → 只枚举出结构化的那个；
 * **只有正文、结构化字段没有** → 一个都枚举不出来。后者是前者的反证，缺了它，
 * 一个偷偷去解析正文的实现照样能让第一条通过。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { attachSpillPolicy } from '@/context/spill-policy';
import { runAgentLoop } from '@/loop/run';
import { createRegistry } from '@/registry/index';
import { openSessionLog } from '@/session/log';
import type { SessionEvent, ToolResultEvent } from '@/session/types';
import { recordedSpillsOf } from '@/tools/blob-read';

import {
  fakeTool,
  makeLoopFixture,
  textStep,
  toolStep,
  userInput,
  type LoopFixture,
} from '../loop/support';

let fixture: LoopFixture | undefined;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 一个格式合法、但从没被写进去过的定位符：用作正文诱饵。 */
const DECOY = 'a'.repeat(64);

function toolResults(events: readonly SessionEvent[]): readonly ToolResultEvent[] {
  return events.filter((event): event is ToolResultEvent => event.type === 'tool.result');
}

/** 跑一次「两个工具都吐出超阈输出、随后收尾」的运行。 */
async function runWithSpills(
  fx: LoopFixture,
  outputs: readonly string[],
  limit: number,
): Promise<void> {
  const registry = createRegistry();
  attachSpillPolicy({ bus: registry.events, blobs: fx.toolContext.blobs, limit });
  await runAgentLoop({
    runId: 'run-spill',
    log: fx.log,
    model: fx.model,
    modelName: 'test-model',
    bus: registry.events,
    tools: outputs.map((output, index) =>
      fakeTool({ name: `Probe${index}`, reply: { ok: true, output } }),
    ),
    toolContext: fx.toolContext,
    events: fx.sink,
    input: userInput('去查一下'),
  });
}

describe('溢出的定位符落进会话日志的结构化字段', () => {
  it('溢出时 tool.result 事件带上定位符与完整内容字节数，且定位符指向的正是全文', async () => {
    const full = '汉'.repeat(200);
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'c1', name: 'Probe0' }]),
      textStep('查完了'),
    ]);

    await runWithSpills(fixture, [full], 50);

    const [event] = toolResults(await fixture.records());
    const locator = event?.locator ?? '';
    expect(event?.bytes).toBe(encoder.encode(full).byteLength);
    expect(decoder.decode(await fixture.toolContext.blobs.get(locator))).toBe(full);
    // 事件里的正文是给模型看的预览，**不是**全文——两者混同就等于没溢出。
    expect(event?.output.length).toBeLessThan(full.length);
  });

  it('未溢出时 locator 与 bytes 两个字段根本不出现', async () => {
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'c1', name: 'Probe0' }]),
      textStep('查完了'),
    ]);

    await runWithSpills(fixture, ['短'], 50);

    const [event] = toolResults(await fixture.records());
    // `undefined` 混进事件会被 JSON 序列化悄悄吃掉，重放回来的形状与写进去的不一致；
    // 断言键根本不存在，才守得住「日志逐字可重建」。
    expect(Object.keys(event ?? {})).toEqual(['type', 'callId', 'name', 'output', 'isError']);
  });

  it('落盘失败时定位符与字节数一并缺席——两者同生共死，绝不留下查不回来的大小', async () => {
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'c1', name: 'Probe0' }]),
      textStep('查完了'),
    ]);
    const registry = createRegistry();
    attachSpillPolicy({
      bus: registry.events,
      blobs: {
        ...fixture.toolContext.blobs,
        put: async () => {
          throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
        },
      },
      limit: 50,
    });

    await runAgentLoop({
      runId: 'run-enospc',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      bus: registry.events,
      tools: [fakeTool({ name: 'Probe0', reply: { ok: true, output: 'x'.repeat(500) } })],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      input: userInput('去查一下'),
    });

    const [event] = toolResults(await fixture.records());
    expect(Object.keys(event ?? {})).toEqual(['type', 'callId', 'name', 'output', 'isError']);
  });
});

describe('重放会话日志能机械枚举出全部定位符与大小', () => {
  it('重开日志（相当于换个进程）后仍能枚举出本会话产生过的全部溢出', async () => {
    const outputs = ['甲'.repeat(200), '乙'.repeat(300)];
    fixture = await makeLoopFixture([
      toolStep([
        { callId: 'c1', name: 'Probe0' },
        { callId: 'c2', name: 'Probe1' },
      ]),
      textStep('查完了'),
    ]);

    await runWithSpills(fixture, outputs, 50);

    // 重开一个 SessionLog：进程内什么都不剩，只有盘上的日志。
    const reopened = openSessionLog({ store: fixture.log.store, sessionId: fixture.log.sessionId });
    const replayed = (await reopened.records()).map((record) => record.value);
    const spills = recordedSpillsOf(replayed);

    expect(spills.map((spill) => spill.callId)).toEqual(['c1', 'c2']);
    expect(spills.map((spill) => spill.bytes)).toEqual(
      outputs.map((output) => encoder.encode(output).byteLength),
    );
    for (const [index, spill] of spills.entries()) {
      expect(decoder.decode(await fixture.toolContext.blobs.get(spill.locator))).toBe(
        outputs[index],
      );
    }
  });

  it('枚举只看结构化字段：正文里的诱饵定位符一个都不会被收进来', async () => {
    fixture = await makeLoopFixture([]);
    const real = (await fixture.toolContext.blobs.put(encoder.encode('真正的全文'))).locator;
    await fixture.log.append([
      {
        type: 'tool.result',
        callId: 'c1',
        name: 'Probe',
        output: `预览……[完整输出共 999 字节，locator=${DECOY}]`,
        locator: real,
        bytes: 5,
      },
    ]);

    const spills = recordedSpillsOf((await fixture.log.records()).map((record) => record.value));

    expect(spills).toEqual([{ callId: 'c1', name: 'Probe', locator: real, bytes: 5 }]);
  });

  it('只写在正文里的定位符枚举不出来——这条是上一条的反证', async () => {
    fixture = await makeLoopFixture([]);
    await fixture.log.append([
      {
        type: 'tool.result',
        callId: 'c1',
        name: 'Probe',
        output: `预览……[完整输出共 999 字节，locator=${DECOY}]`,
      },
    ]);

    expect(recordedSpillsOf((await fixture.log.records()).map((record) => record.value))).toEqual(
      [],
    );
  });
});
