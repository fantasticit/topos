/**
 * tasks 2.4–2.7：`blob_read` —— 让「完整内容可经定位符回读」这句承诺对模型真的成立。
 *
 * 三条性质在本文件里比"能读出来"重要得多：
 *
 *  1. **白名单只能来自会话日志**。对象库是进程级、内容寻址、跨会话去重的，
 *     它没有、也不该有访问控制；能读什么由「本会话产生过什么」决定，
 *     而那件事的唯一真相来源是会话日志。用进程内缓存做白名单的话，
 *     进程一重启全部回读作废，而这种失效在单进程的测试里永远看不见。
 *  2. **拒绝不得泄露对象是否存在**。否则 `blob_read` 就成了一个探针：
 *     拿定位符挨个试，就能问出别的会话往对象库里放过什么。
 *  3. **回读不是绕过截断的后门**。工具照旧返回全文，截断仍然只发生在拦截点上。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { SPILL_CONFIG_KEY } from '@/runtime';
import { blobReadToolExtension } from '@/register';
import {
  BLOB_END_NOTE,
  BLOB_MORE_NOTE,
  BLOB_READ_TOOL_NAME,
  createBlobReadTool,
  createSessionRecordedLocators,
} from '@/blob-read';
import {
  openSessionLog,
  TRUNCATION_MARKER,
  type BlobLocator,
  type BlobRef,
  type BlobStore,
  type ToolContext,
  type ToolResult,
} from '@topos/core';
import {
  makeAgentFixture,
  makeLoopFixture,
  textStep,
  toolStep,
  userInput,
  type AgentFixture,
  type LoopFixture,
  type ScriptedAttempt,
} from '@topos/core/testing';

let fixture: LoopFixture | undefined;

const encoder = new TextEncoder();

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 把一段内容落进对象库，并按溢出发生过的样子记进会话日志。 */
async function spilled(fx: LoopFixture, text: string): Promise<BlobRef> {
  const ref = await fx.toolContext.blobs.put(encoder.encode(text));
  await fx.log.append([
    {
      type: 'tool.result',
      callId: 'c1',
      name: 'Probe',
      output: '预览……',
      locator: ref.locator,
      bytes: ref.bytes,
    },
  ]);
  return ref;
}

/**
 * 说明行（首行），并抹掉定位符本身。
 *
 * 抹定位符是必要的：它是 64 位十六进制，里面随机出现 `10`、`5` 这种待断言的数字
 * 是大概率事件，不抹的话「响应指明了总长度」这条断言会靠巧合通过。
 */
function noteLineOf(result: ToolResult, locator: string): string {
  return result.output.slice(0, result.output.indexOf('\n')).replace(locator, '');
}

/** 说明行之后的正文。用它断言"只有这一段进了上下文"，而不是靠 `endsWith`。 */
function bodyOf(result: ToolResult): string {
  return result.output.slice(result.output.indexOf('\n') + 1);
}

function readTool(fx: LoopFixture): ReturnType<typeof createBlobReadTool> {
  return createBlobReadTool({ locators: createSessionRecordedLocators(fx.log) });
}

describe('blob_read 工具类别', () => {
  it('由上下文插件声明为读取', async () => {
    fixture = await makeLoopFixture([]);

    expect(readTool(fixture).kind).toBe('read');
  });
});

async function readRange(
  fx: LoopFixture,
  input: unknown,
  context?: ToolContext,
): Promise<ToolResult> {
  return readTool(fx).execute(input, context ?? fx.toolContext);
}

/** 记录每一次对象库访问：用来证明「拒绝时压根没去问对象库」。 */
function spyingBlobs(inner: BlobStore, touched: BlobLocator[]): BlobStore {
  return {
    async put(content: Uint8Array): Promise<BlobRef> {
      return inner.put(content);
    },
    async get(locator: BlobLocator): Promise<Uint8Array> {
      touched.push(locator);
      return inner.get(locator);
    },
    async stat(locator: BlobLocator): Promise<BlobRef | undefined> {
      touched.push(locator);
      return inner.stat(locator);
    },
  };
}

describe('blob_read 按范围分段取回', () => {
  it('只有请求的那一段进上下文，且响应指明总长度与还有后续', async () => {
    fixture = await makeLoopFixture([]);
    const ref = await spilled(fixture, 'abcdefghij');

    const result = await readRange(fixture, { locator: ref.locator, offset: 2, length: 3 });

    expect(result.ok).toBe(true);
    expect(bodyOf(result)).toBe('cde');
    // 「共多少」必须说清楚：模型只有知道总长才判断得出自己看到的是多大一片。
    expect(noteLineOf(result, ref.locator)).toContain(String(ref.bytes));
    expect(result.output).toContain(BLOB_MORE_NOTE);
    // 续读起点要能直接用，否则模型只能自己算偏移，算错就漏读一段而不自知。
    expect(noteLineOf(result, ref.locator)).toContain('5');
  });

  it('取到末尾时明说没有后续，不再报续读起点', async () => {
    fixture = await makeLoopFixture([]);
    const ref = await spilled(fixture, 'abcdefghij');

    const result = await readRange(fixture, { locator: ref.locator, offset: 5, length: 5 });

    expect(bodyOf(result)).toBe('fghij');
    expect(result.output).toContain(BLOB_END_NOTE);
    expect(result.output).not.toContain(BLOB_MORE_NOTE);
  });

  it('不给范围就返回全文——工具不自己截断，那是拦截点的事', async () => {
    fixture = await makeLoopFixture([]);
    const full = 'z'.repeat(4000);
    const ref = await spilled(fixture, full);

    const result = await readRange(fixture, { locator: ref.locator });

    expect(result.ok).toBe(true);
    expect(bodyOf(result)).toBe(full);
    expect(result.output).toContain(BLOB_END_NOTE);
  });

  it('范围切在多字节字符中间时收缩到完整字符边界，不吐出替换字符', async () => {
    fixture = await makeLoopFixture([]);
    // '汉' 是三字节：[1, 11) 两头都切在字符中间。
    const ref = await spilled(fixture, '汉'.repeat(10));

    const result = await readRange(fixture, { locator: ref.locator, offset: 1, length: 10 });

    expect(bodyOf(result)).toBe('汉汉');
    expect(result.output).not.toContain('�');
    // 实际返回的区间要如实报告，否则模型按自己请求的偏移续读会漏掉一个字符。
    expect(noteLineOf(result, ref.locator)).toContain('9');
  });

  it('范围窄到装不下一个字符时仍返回一个完整字符——否则模型续读会原地踏步', async () => {
    fixture = await makeLoopFixture([]);
    const ref = await spilled(fixture, '汉'.repeat(3));

    const result = await readRange(fixture, { locator: ref.locator, offset: 1, length: 1 });

    expect(bodyOf(result)).toBe('汉');
    expect(result.output).toContain(BLOB_MORE_NOTE);
    // 续读起点必须前进到 6，否则模型照着它再读一次仍是同一个字符。
    expect(noteLineOf(result, ref.locator)).toContain('6');
  });
});

describe('blob_read 的白名单来自会话日志投影', () => {
  it('端口建好之后才写进日志的定位符照样能回读——白名单不是建端口那一刻的快照', async () => {
    fixture = await makeLoopFixture([]);
    const tool = readTool(fixture);
    const ref = await spilled(fixture, '后写进来的内容');

    const result = await tool.execute({ locator: ref.locator }, fixture.toolContext);

    expect(result.ok).toBe(true);
    expect(bodyOf(result)).toBe('后写进来的内容');
  });

  it('换一个 SessionLog 实例（相当于进程重启）后回读仍然成立', async () => {
    fixture = await makeLoopFixture([]);
    const ref = await spilled(fixture, '重启前落下的内容');
    const reopened = openSessionLog({ store: fixture.log.store, sessionId: fixture.log.sessionId });
    const tool = createBlobReadTool({ locators: createSessionRecordedLocators(reopened) });

    const result = await tool.execute({ locator: ref.locator }, fixture.toolContext);

    expect(result.ok).toBe(true);
    expect(bodyOf(result)).toBe('重启前落下的内容');
  });

  it('日志里只记了定位符没记大小时，回读退回按实际内容长度作答', async () => {
    fixture = await makeLoopFixture([]);
    const ref = await fixture.toolContext.blobs.put(encoder.encode('只有定位符'));
    await fixture.log.append([
      { type: 'tool.result', callId: 'c1', name: 'Probe', output: '预览……', locator: ref.locator },
    ]);

    const result = await readRange(fixture, { locator: ref.locator });

    expect(result.ok).toBe(true);
    expect(bodyOf(result)).toBe('只有定位符');
    // 总长退回按实际内容算，而不是含糊其辞或干脆不说。
    expect(noteLineOf(result, ref.locator)).toContain(String(ref.bytes));
  });

  it('tool.result 附件的定位符也进入本会话回读白名单', async () => {
    fixture = await makeLoopFixture([]);
    const ref = await fixture.toolContext.blobs.put(encoder.encode('MCP 二进制结果'));
    await fixture.log.append([
      {
        type: 'tool.result',
        callId: 'mcp-1',
        name: 'mcp__remote__download',
        output: '已生成附件',
        attachments: [
          { locator: ref.locator, mediaType: 'application/octet-stream', bytes: ref.bytes },
        ],
      },
    ]);

    const result = await readRange(fixture, { locator: ref.locator });

    expect(result.ok).toBe(true);
    expect(bodyOf(result)).toBe('MCP 二进制结果');
  });
});

describe('blob_read 拒绝本会话没产生过的定位符', () => {
  it('对象确实躺在库里、但本会话没产生过它时被拒，且响应与「压根不存在」逐字相同', async () => {
    fixture = await makeLoopFixture([]);
    // 对象库是进程级、跨会话去重的：别的会话放进去的东西，本会话不该读得到。
    const ref = await fixture.toolContext.blobs.put(encoder.encode('别的会话留下的秘密'));
    const touched: BlobLocator[] = [];

    const present = await readRange(
      fixture,
      { locator: ref.locator },
      {
        ...fixture.toolContext,
        blobs: spyingBlobs(fixture.toolContext.blobs, touched),
      },
    );
    // 同一个定位符，换一个空对象库——这次它是真的不存在。
    const emptyFixture = await makeLoopFixture([]);
    const absent = await readRange(emptyFixture, { locator: ref.locator });
    await emptyFixture.cleanup();

    expect(present.ok).toBe(false);
    expect(present.code).toBe('invalid-input');
    // 逐字相同：两种情形的回答里没有任何一位比特能用来判断对象在不在。
    expect(present.output).toBe(absent.output);
    // 更彻底的一条：连问都没问过对象库，时序差异也无从泄露。
    expect(touched).toEqual([]);
  });

  it('形如路径的定位符走同一条拒绝路径，不抛异常', async () => {
    fixture = await makeLoopFixture([]);

    const result = await readRange(fixture, { locator: '../../etc/hosts' });

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
  });

  it('记录在案但对象已被清理时说清楚是内容没了，而不是伪装成不存在', async () => {
    fixture = await makeLoopFixture([]);
    const ref = await spilled(fixture, '待会儿要被清掉');

    const result = await readRange(
      fixture,
      { locator: ref.locator },
      {
        ...fixture.toolContext,
        blobs: {
          ...fixture.toolContext.blobs,
          get: async () => {
            throw new Error('BLOB_NOT_FOUND');
          },
        },
      },
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('read-failed');
  });
});

describe('blob_read 的越界范围是入参错误，走返回值不抛异常', () => {
  const cases: readonly (readonly [string, unknown])[] = [
    ['起点超出总长', { offset: 99 }],
    ['起点为负', { offset: -1 }],
    ['起点非整数', { offset: 1.5 }],
    ['长度为零', { length: 0 }],
    ['长度为负', { length: -3 }],
    ['长度非整数', { length: 2.5 }],
    ['定位符不是字符串', { locator: 42 }],
  ];

  for (const [name, extra] of cases) {
    it(`${name}：返回失败结果而不是抛出`, async () => {
      fixture = await makeLoopFixture([]);
      const ref = await spilled(fixture, 'abcdefghij');
      const touched: BlobLocator[] = [];
      const context: ToolContext = {
        ...fixture.toolContext,
        blobs: spyingBlobs(fixture.toolContext.blobs, touched),
      };

      const result = await readRange(
        fixture,
        { locator: ref.locator, ...(extra as object) },
        context,
      );

      expect(result.ok).toBe(false);
      expect(result.code).toBe('invalid-input');
      // 越界请求不该先把一坨内容从库里拉出来再发现自己越界。
      expect(touched).toEqual([]);
    });
  }
});

describe('回读不是绕过截断的后门', () => {
  let agentFixture: AgentFixture | undefined;

  afterEach(async () => {
    await agentFixture?.cleanup();
    agentFixture = undefined;
  });

  it('贪心回读自动限制为一页，沿用原件引用并保留准确续读坐标', async () => {
    const full = 'q'.repeat(4000);
    // 脚本数组先空着交给夹具：定位符要等内容落进对象库才有，脚本才写得出这次调用。
    const attempts: ScriptedAttempt[] = [];
    agentFixture = await makeAgentFixture({ attempts });
    const ref = await agentFixture.runtime.blobs.put(encoder.encode(full));
    await agentFixture.session.log.append([
      {
        type: 'tool.result',
        callId: 'c1',
        name: 'Probe',
        output: '预览……',
        locator: ref.locator,
        bytes: ref.bytes,
      },
    ]);
    // 模型只给定位符、没给范围——正是「一次回读把整坨内容灌回上下文」的形态。
    attempts.push(
      toolStep([{ callId: 'a', name: BLOB_READ_TOOL_NAME, input: { locator: ref.locator } }]),
      textStep('读完了'),
    );
    const spill = { outputLimit: 500 };
    const agent = agentFixture.agent({
      extensions: { [SPILL_CONFIG_KEY]: spill },
      toolExtensions: [blobReadToolExtension()],
    });

    await agent.start({ input: userInput('把那份内容读回来') });

    const results = (await agentFixture.records()).filter(
      (event) => event.type === 'tool.result' && event.callId === 'a',
    );
    const result = results[0];
    expect(results).toHaveLength(1);
    if (result?.type !== 'tool.result') {
      throw new Error('缺少回读的 tool.result');
    }
    // 分页复用同一原件，不能把带页头的正文另存成“全文”。
    expect(result.locator).toBe(ref.locator);
    expect(result.bytes).toBe(ref.bytes);
    // 截断说明只说一遍：core 的标记不再叠在本插件的附注前面。
    expect(result.output).not.toContain(TRUNCATION_MARKER);
    expect(result.output).toContain(BLOB_MORE_NOTE);
    expect(result.output.length).toBeLessThan(full.length);
  });
});

/**
 * **`length` 的说明要写出再次截断的阈值。** 「缺省读到末尾（随后可能被截断）」是一句
 * 假设措辞——阈值是确定的（溢出策略的那个数），模型据它决定每段取多大。阈值由装配方
 * 给，工具不猜：不给时说明里不出现任何数字。
 */
describe('blob_read 的 length 说明带上装配方给的阈值', () => {
  function lengthDescriptionOf(tool: ReturnType<typeof createBlobReadTool>): string {
    const length = tool.inputSchema.properties?.length as Record<string, unknown>;
    return String(length.description);
  }

  it('给了 outputLimit 就写进说明；换一个数说明跟着变', async () => {
    fixture = await makeLoopFixture([]);
    const locators = createSessionRecordedLocators(fixture.log);

    const small = createBlobReadTool({ locators, outputLimit: 1234 });
    const large = createBlobReadTool({ locators, outputLimit: 98765 });

    expect(lengthDescriptionOf(small)).toContain('1234');
    expect(lengthDescriptionOf(small)).not.toContain('98765');
    expect(lengthDescriptionOf(large)).toContain('98765');
  });

  it('不给 outputLimit 时说明里不出现任何数字——不替装配方猜阈值', async () => {
    fixture = await makeLoopFixture([]);

    const tool = readTool(fixture);

    expect(lengthDescriptionOf(tool)).not.toMatch(/\d/);
  });
});
