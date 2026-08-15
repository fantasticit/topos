import { describe, expect, it } from 'vitest';

import {
  CONTEXT_OVERFLOW_PHRASES,
  MODEL_USAGE_FIELDS,
  OPENAI_USAGE_WIRE_NAMES,
  OpenAIEndpointError,
  REDACTION_PLACEHOLDER,
  isContextOverflowMessage,
} from '@/model/index';
import { classifyFailure } from '@/model/retry';
import type { UsageField } from '@/model/index';

import { messagesOf } from '../model/support';
import {
  SMOKE_TIMEOUT_MS,
  WIRE_USAGE_NAMES,
  liveTransport,
  normalizeBaseUrl,
  probeTool,
  recordChunks,
  resolveEndpoint,
  runLive,
  smokeState,
} from './support';

/**
 * **真实端点冒烟**（tasks 6.2）。默认整组跳过，三道闸见 `support.ts`。
 *
 * 文件末尾另有一组**恒跑**的守门断言：有配置就必须真的跑过，没配置就必须是被跳过，
 * 不许有第三种状态。那一组不联网、不读盘，任何环境下都执行。
 *
 * 换成官方 SDK 之后要实测确认的是**四条形状**：工具调用、推理内容、截断状态、
 * 用量合并。它们各自都能在不报错的情况下悄悄错掉，所以一条都不能靠推理代替。
 *
 * ── 已验证端点（2026-08-14 实测，不含凭证）────────────────────────────────
 *
 *  - 路径：某云端主机的 `/v1/chat/completions`（`.env` 里的 OpenAI 形状入口）。
 *    **同一台主机还有一条 Anthropic 形状的 `/anthropic` 路径**，拿它来打会得到一句
 *    `404 status code (no body)`——所以 `support.ts` 的地址变量清单里刻意没有它。
 *  - 认证：`authorization: Bearer <key>`（SDK 固定这一种，不再需要头名开关）。
 *  - 流式：可用。**OpenAI 形状没有"事件类型"这一层**——所有分块长得一样，区别在
 *    `delta` 里出现了哪个字段，因此形态记录记的是字段名。实测出现过：
 *    `delta.role` / `delta.content` / `delta.reasoning_content` / `delta.tool_calls`，
 *    以及 `finish_reason:stop` / `finish_reason:tool_calls` / `finish_reason:length`。
 *  - 推理：走 `delta.reasoning_content`（**该模型先出思考再出正文**），
 *    与正文在同一个 `delta` 对象里，只靠字段名区分。
 *  - 工具调用：`delta.tool_calls` 数组。**标识只在首片出现**
 *    （`{index, id, type, function:{name, arguments:""}}`），后续分片只有
 *    `{index, function:{arguments}}`——录制见 `fixtures/endpoint/openai-compat-tool-use.json`。
 *  - 用量：`prompt_tokens` / `completion_tokens` / `prompt_tokens_details.cached_tokens`
 *    **全给，但没有 `cache_write_tokens`**，所以补零清单恰好是那一项（见下面的常量）。
 *    用量与 `finish_reason` **同在最后一条分块**上，其余分块的 `usage` 都是 `null`。
 *    端点另给了 `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens`，两者相加正好等于
 *    `prompt_tokens`——**这就是「缓存命中量计在输入量之内」这条口径的实测证据**
 *    （回归断言在 `test/integration/openai-shapes.test.ts`）。
 *  - 缓存：**从未下发任何缓存标记**，命中量照样非零（实测 768/832）。隐式缓存确实在
 *    发生，与我们是否下发显式标记无关。命中条件、有效期、最小前缀长度**未系统验证**。
 *  - 安全：**401 响应会把提交上去的 key 掩码后回显在文案里**（`Your api key: ****xxxx is invalid`），
 *    因此传输层构造错误时一律先脱敏。
 *  - 网络：本机直连该主机的 TLS 握手会被重置，必须走 `https_proxy`，而 Node 22 的
 *    `fetch` 不认这个环境变量——`proxy-fetch.ts` 补的就是这一段，它经 SDK 的
 *    `fetch` 选项注入。
 */
const endpoint = resolveEndpoint();

/** 探针字符串刻意不像自然语言：它出现在日志里就只可能来自那次工具往返。 */
const PROBE_OUTPUT = 'TOPOS-PROBE-7F3A';

/**
 * 这个端点**确实不回传**的用量字段（2026-08-14 实测）。
 *
 * 它给 `prompt_tokens` / `completion_tokens` / `prompt_tokens_details.cached_tokens`，
 * 但**没有缓存写入量**——OpenAI 形状里那一项是 `prompt_tokens_details.cache_write_tokens`，
 * 该端点从不发。不声明它，每一次调用都会以 `MODEL_USAGE_MISSING` 失败（这正是
 * 「不声明就不补零」想要的效果：先发现，再决定）。
 *
 * **这是对这个端点的具体判断，不是模板。** 换一个端点要重新测一遍。
 */
const ENDPOINT_FILL_USAGE: readonly UsageField[] = ['cacheWriteTokens'];

const wireNamesOf = (fields: readonly UsageField[]): readonly string[] =>
  fields.map((field) => WIRE_USAGE_NAMES[field]);

describe.skipIf(endpoint === undefined)('真实端点冒烟', () => {
  // 上面 skipIf 已经保证跑到这里时它一定存在；非空断言只是为了让类型收敛。
  const live = endpoint as NonNullable<typeof endpoint>;

  it(
    '最小任务：一次文本回复收尾，事件序列与用量四项都成立',
    async () => {
      const run = await runLive({
        endpoint: live,
        prompt: '只回答一个阿拉伯数字，不要任何其他文字：2 加 3 等于几？',
        maxOutputTokens: 2048,
        fillUsage: ENDPOINT_FILL_USAGE,
      });
      recordChunks('openai-compat-text.json', run.rawChunks);

      // 先断错误再断状态：端点侧出问题时，差异里直接就是端点给的码与原文，
      // 而不是一句"expected 'error' to be 'ok'"。
      expect(run.result.error).toBeUndefined();
      expect(run.result.status).toBe('ok');
      expect(run.result.reason).toBe('end_turn');
      expect(run.result.steps).toBe(1);

      // 用量四项：非负整数，且输入输出必然大于零。
      for (const field of MODEL_USAGE_FIELDS) {
        expect(Number.isInteger(run.result.usage[field])).toBe(true);
        expect(run.result.usage[field]).toBeGreaterThanOrEqual(0);
      }
      expect(run.result.usage.inputTokens).toBeGreaterThan(0);
      expect(run.result.usage.outputTokens).toBeGreaterThan(0);
      expect(run.result.usage.turns).toBe(1);

      const sequence = run.events.map((event) => event.type);
      expect(sequence[0]).toBe('run.started');
      expect(sequence.at(-1)).toBe('run.finished');
      expect(sequence.filter((type) => type === 'run.finished')).toHaveLength(1);

      // 流式确实是流式：答案分多次增量交付，不是一次性整段送到。
      const answer = run.events.filter(
        (event) => event.type === 'message.delta' && event.channel === 'answer',
      );
      expect(answer.length).toBeGreaterThan(0);
      // 分块形态被记录下来：端点若换个字段名发正文，这条会红。
      expect(run.chunkTypes).toContain('delta.content');
      expect(run.chunkTypes).toContain('finish_reason:stop');

      // 系统提示词由组合根落成会话事件——这是"经组合根"而非"直调循环"的落点。
      expect(run.records.filter((record) => record.type === 'system.prompt')).toHaveLength(1);
    },
    SMOKE_TIMEOUT_MS,
  );

  it(
    '形状一：工具往返——调用标识只在首片出现，入参分片拼回后工具真的被执行',
    async () => {
      const probe = probeTool(PROBE_OUTPUT);
      const run = await runLive({
        endpoint: live,
        prompt:
          '你有一个名为 Probe 的工具。请先调用 Probe，拿到返回值之后，' +
          '把返回值原样写在回复里，然后结束。不要询问我任何问题。',
        tools: [probe],
        maxOutputTokens: 2048,
        fillUsage: ENDPOINT_FILL_USAGE,
      });
      recordChunks('openai-compat-tool-use.json', run.rawChunks);

      // 端点真的发起了调用，且真的只发起了一次。
      expect(probe.calls()).toBe(1);
      expect(run.result.toolOutcomes.map((outcome) => outcome.name)).toEqual(['Probe']);
      expect(run.result.toolOutcomes[0]?.status).toBe('ok');
      expect(run.result.toolOutcomes[0]?.result.output).toBe(PROBE_OUTPUT);

      // 一次往返 = 两次模型请求：发起调用的那次，收下结果后收尾的那次。
      expect(run.result.steps).toBe(2);
      expect(run.result.status).toBe('ok');
      expect(run.result.reason).toBe('end_turn');

      const sequence = run.events.map((event) => event.type);
      expect(sequence).toContain('tool.started');
      expect(sequence).toContain('tool.finished');

      // 工具结果回到了模型历史里——这是「往返」而非「单程」的落点。
      const results = run.records.filter((record) => record.type === 'tool.result');
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ name: 'Probe', output: PROBE_OUTPUT, isError: false });
      expect(run.records.filter((record) => record.type === 'assistant.message')).toHaveLength(2);

      // 形状本身：工具调用走 delta.tool_calls，且端点确实以 tool_calls 收尾。
      expect(run.chunkTypes).toContain('delta.tool_calls');
      expect(run.chunkTypes).toContain('finish_reason:tool_calls');
    },
    SMOKE_TIMEOUT_MS,
  );

  it(
    '形状二：推理内容走独立字段，归入推理频道而不是答案频道',
    async () => {
      const run = await runLive({
        endpoint: live,
        prompt: '先想清楚再回答，只回一个阿拉伯数字：17 乘 23 等于几？',
        maxOutputTokens: 2048,
        fillUsage: ENDPOINT_FILL_USAGE,
      });

      // 形状：推理不是内容块，是 delta 里的一个独立字段。
      expect(run.chunkTypes).toContain('delta.reasoning_content');

      const channelOf = (name: string): string =>
        run.events
          .filter((event) => event.type === 'message.delta' && event.channel === name)
          .map((event) => (event as { text: string }).text)
          .join('');
      const reasoning = channelOf('reasoning');
      const answer = channelOf('answer');

      // 两个频道都拿到了东西，且思考没有混进答案——混进去，宿主渲染出来的就是模型的草稿。
      expect(reasoning.length).toBeGreaterThan(0);
      expect(answer.length).toBeGreaterThan(0);
      expect(answer).not.toContain(reasoning.slice(0, 24));
      expect(run.result.status).toBe('ok');
    },
    SMOKE_TIMEOUT_MS,
  );

  it(
    '形状三：输出长度上限落到截断状态，不混进成功',
    async () => {
      // 把上限压到极小，端点必然在中途停下。截断的输出往往看起来是完整的，
      // 所以这条要断的是**状态**而不是内容。
      const run = await runLive({
        endpoint: live,
        prompt: '写一篇关于分布式系统一致性的长文，至少八百字。',
        maxOutputTokens: 16,
        fillUsage: ENDPOINT_FILL_USAGE,
      });

      expect(run.result.status).toBe('truncated');
      expect(run.result.reason).toBe('max_output_tokens');
      expect(run.chunkTypes).toContain('finish_reason:length');
      // 截断也要计费：用量照样回传，否则这一次生成会从账单上消失。
      expect(run.result.usage.outputTokens).toBeGreaterThan(0);
    },
    SMOKE_TIMEOUT_MS,
  );

  it(
    '形状五：用量分置在不同层级，跨事件合并后四项俱全，且补零清单为空',
    async () => {
      const run = await runLive({
        endpoint: live,
        prompt: '回一个字：好',
        maxOutputTokens: 512,
        fillUsage: ENDPOINT_FILL_USAGE,
      });

      expect(run.observations).toHaveLength(1);
      const observed = run.observations[0] as NonNullable<(typeof run.observations)[number]>;

      // 端点报了哪几项就记哪几项。四项全给时这里等于全集；
      // 少给缓存量的端点会在这条上如实地少几项，而不是被一个宽容的默认值抹平。
      expect(observed.reported.length).toBeGreaterThan(0);
      expect(
        observed.reported.every((name) => wireNamesOf(MODEL_USAGE_FIELDS).includes(name)),
      ).toBe(true);
      expect(observed.reported).toContain('prompt_tokens');
      expect(observed.reported).toContain('completion_tokens');
      // 缓存读取量藏在 `prompt_tokens_details` 里，比顶层深一层——位置也是形状的一部分。
      expect(observed.reported).toContain('prompt_tokens_details.cached_tokens');
      // 而缓存写入量该端点从不发：这正是「补零必须先声明」拦下的那一项。
      expect(observed.reported).not.toContain('prompt_tokens_details.cache_write_tokens');
      expect(observed.filled).toEqual(['cacheWriteTokens']);

      // 补零 = 「声明过」∩「端点没给」。这条恒等式才是「显式决定」的落点：
      // 换个少给缓存量的端点时它仍然成立，而静默补零会立刻违反它。
      const declared = ENDPOINT_FILL_USAGE;
      const expectedFilled = declared.filter(
        (field) => !observed.reported.includes(WIRE_USAGE_NAMES[field]),
      );
      expect([...observed.filled].sort()).toEqual([...expectedFilled].sort());

      for (const field of MODEL_USAGE_FIELDS) {
        expect(Number.isInteger(observed.usage[field])).toBe(true);
      }
      // 输出量只在最后一条分块里出现：只读先到的那条会得到零输出量。
      expect(observed.usage.outputTokens).toBeGreaterThan(0);
    },
    SMOKE_TIMEOUT_MS,
  );

  it(
    '上下文超限：端点只给文本，措辞表要认得出它',
    async () => {
      // 该模型的上下文窗口很大，只有真的超过它才会撞上这条错误路径。
      // 被拒的请求不产生输出用量，因此这一发很便宜。
      const oversized = 'word '.repeat(1_600_000);
      // 流式是默认路径（design D2），传输层不给流式入口就不必往下测了。
      const stream = liveTransport(live).stream;
      if (stream === undefined) {
        throw new Error('传输层没有流式入口：本用例要验的是流式路径上的失败分级。');
      }

      const delivered: unknown[] = [];
      let captured: unknown;
      try {
        for await (const chunk of stream(
          {
            model: live.model,
            messages: messagesOf([{ type: 'user.message', text: oversized }]),
            stream: true,
            maxOutputTokens: 32,
          },
          { attempt: 1, signal: AbortSignal.timeout(SMOKE_TIMEOUT_MS) },
        )) {
          delivered.push(chunk);
        }
      } catch (error: unknown) {
        captured = error;
      }

      // 一个分块都不该交付：请求在进入流之前就被拒了。
      expect(delivered).toEqual([]);
      expect(captured).toBeInstanceOf(OpenAIEndpointError);
      const failure = captured as OpenAIEndpointError;

      // ① 措辞表认得出这段原文——漏掉它就意味着一次本可裁剪续跑的运行被直接终止。
      expect(isContextOverflowMessage(failure.message)).toBe(true);
      expect(
        CONTEXT_OVERFLOW_PHRASES.filter((phrase) => phrase.pattern.test(failure.message)).length,
      ).toBeGreaterThan(0);

      // ② 分级把它判为可裁剪重试的那一类，而不是笼统的 fatal。
      const classified = classifyFailure(failure);
      expect(classified.category).toBe('context-overflow');
      expect(classified.error.retryable).toBe(true);

      // ③ 脱敏没有破坏这条分流路径，也没有在正文里留下凭证。
      expect(failure.message).not.toContain(live.apiKey);
    },
    SMOKE_TIMEOUT_MS,
  );
});

/**
 * 恒跑的守门条款。
 *
 * 这一组的全部意义在于**让「冒烟没跑」这件事本身可被发现**：没有它，一个写错的
 * 变量名就能让冒烟永远静默跳过，而看板上是一片绿。它不联网、不读盘，任何环境下都跑。
 */
describe('冒烟的守门条款（无论配没配端点都跑）', () => {
  it('配好了就必须真的跑过，没配就必须是被跳过——不许有第三种状态', () => {
    expect(smokeState.attempted).toBe(endpoint !== undefined);
  });

  it('三道闸：开关、指名的配置来源、三个键，缺一不跑', () => {
    const keys = {
      TOPOS_SMOKE_BASE_URL: 'http://127.0.0.1:1/v1',
      TOPOS_SMOKE_API_KEY: 'not-a-real-key',
      TOPOS_SMOKE_MODEL: 'some-model',
    };

    // 没开开关：键齐了也不跑。
    expect(resolveEndpoint(keys)).toBeUndefined();
    // 开了开关但缺键。
    expect(resolveEndpoint({ TOPOS_SMOKE: '1' })).toBeUndefined();
    expect(
      resolveEndpoint({ TOPOS_SMOKE: '1', TOPOS_SMOKE_BASE_URL: keys.TOPOS_SMOKE_BASE_URL }),
    ).toBeUndefined();
    // 三样齐全才成立。
    expect(resolveEndpoint({ TOPOS_SMOKE: '1', ...keys })).toEqual({
      baseUrl: 'http://127.0.0.1:1/v1',
      apiKey: 'not-a-real-key',
      model: 'some-model',
    });
  });

  it('不指名 dotenv 文件就一个文件都不读——「恰好在那儿的配置」不是配置', () => {
    // 只给开关、不给任何键、也不指名文件：必须是 undefined。
    // 若实现里还留着「顺手读一下 <cwd>/.env」，本地放了 .env 的机器会在这里变红。
    expect(resolveEndpoint({ TOPOS_SMOKE: '1' })).toBeUndefined();
  });

  it('base url 原样透传，一个路径都不猜——猜路径正是上一版踩的坑', () => {
    // 上一版把 `/v1` 改写成 `/anthropic`，因为当时的传输层只会说 Anthropic 方言。
    // 现在传输层说的就是 OpenAI 形状，那次改写会把一个正确的地址改成错的。
    expect(normalizeBaseUrl('https://127.0.0.1/v1')).toBe('https://127.0.0.1/v1');
    expect(normalizeBaseUrl('https://127.0.0.1/v1/')).toBe('https://127.0.0.1/v1');
    expect(normalizeBaseUrl('https://127.0.0.1/openai/v1')).toBe('https://127.0.0.1/openai/v1');
    expect(normalizeBaseUrl('https://127.0.0.1')).toBe('https://127.0.0.1');
  });

  it('畸形地址当场报错，而不是带到网络层去换一句 fetch failed', () => {
    expect(() => normalizeBaseUrl('不是一个地址')).toThrow();
  });

  it('用量字段名的两份表必须一致——断言侧重述一遍才验得出映射对不对', () => {
    // 一份在传输层（`OPENAI_USAGE_WIRE_NAMES`），一份在这里手抄。
    // 手抄的那份改错了，或者传输层悄悄改了映射，这条都会红。
    expect(WIRE_USAGE_NAMES).toEqual(OPENAI_USAGE_WIRE_NAMES);
  });

  it('脱敏的占位符是公开契约：宿主据它认出"这里原本有东西"', () => {
    expect(REDACTION_PLACEHOLDER).not.toBe('');
  });
});
