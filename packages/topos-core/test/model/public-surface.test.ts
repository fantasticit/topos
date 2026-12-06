import { describe, expect, it, vi } from 'vitest';

import * as model from '@/model';

import { collectEvents, createFakeTransport, messagesOf, usage } from './support';

/**
 * 模型子模块的公开面：装配入口与纯逻辑从桶文件就能拿到，端点实现一个都不许有。
 *
 * 本模块不认识任何具体端点，传输层由组合根注入（与沙箱接缝同一规矩）。桶文件里
 * 一旦出现某个端点的工厂，"换端点只换传输层"的承诺当场作废。
 */
describe('model 公开面', () => {
  it('只经桶文件即可完成一次"装缓存断点 → 流式调用 → 拿到用量"的完整链路', async () => {
    const collector = collectEvents();
    const transport = createFakeTransport({
      attempts: [
        {
          chunks: [
            { type: 'message_start', messageId: 'm1' },
            { type: 'text_delta', text: '完成' },
            { type: 'stop', reason: 'end_turn' },
            { type: 'usage', usage: usage({ cacheReadTokens: 512 }) },
          ],
        },
      ],
    });

    const client = model.createModelClient({
      transport,
      events: collector.sink,
      cache: model.createCacheAssembler({ tailSize: 1 }),
    });
    const outcome = await client.call({
      model: 'topos-test-model',
      messages: messagesOf([
        { type: 'system.prompt', text: '你是 Topos。' },
        { type: 'user.message', text: '干活' },
        { type: 'assistant.message', text: '好' },
      ]),
    });

    expect(outcome.result.usage.cacheReadTokens).toBe(512);
    expect(
      model.resolveRunStop({ stopReason: outcome.result.stopReason, turnsUsed: 1, maxTurns: 5 }),
    ).toEqual({ status: 'ok', reason: 'end_turn' });
    expect(collector.deliveredText('answer')).toBe('完成');
  });

  it('桶文件转出分级表与断点常量，消费者不必去引深层路径', () => {
    const missing = [
      'createModelClient',
      'createCacheAssembler',
      'callWithRetry',
      'classifyFailure',
      'readModelStream',
      'createDeliveryTracker',
      'parseUsage',
      'accumulateUsage',
      'resolveRunStop',
      'finalizeResult',
      'checkAppendOnly',
      'cacheTelemetryFields',
      'RETRY_POLICIES',
      'MODEL_TELEMETRY_KEYS',
      'CACHE_TELEMETRY_KEYS',
      'ModelError',
      'isModelError',
    ].filter((name) => !(name in model));

    expect(missing).toEqual([]);
  });

  it('转出的传输层只有一种**线上形状**的实现，没有任何一家端点的实现', () => {
    // 名字里带 transport 的只许是三类：**契约**、写传输层时要用的纯函数、
    // 以及那一份 OpenAI 形状的适配器。
    // `normalizeTransportUsage` 属第二类：补零只许发生在归一这一处（design D9），
    // 不给它，每个传输层只会各写一行 `?? 0`——那样补出来的 0 无人记录，
    // "端点不支持缓存"与"这次没命中"从此不可分。
    // Anthropic Messages 同属线上形状的适配器：一批端点共用这个形状，它自己不认识任何一家。
    const allowed = [
      'ModelTransport',
      'normalizeTransportUsage',
      'createOpenAITransport',
      'createAnthropicTransport',
    ];
    const suspicious = Object.keys(model).filter(
      (name) => /transport/i.test(name) && !allowed.includes(name),
    );

    expect(suspicious).toEqual([]);
  });

  it('桶里的工厂被逐个点名：多出一个端点工厂就变红，而不是靠名字里恰好有 transport', () => {
    // 上一条只拦名字里带 transport 的。真要塞一个端点进来，`createDeepSeekClient`
    // 这种名字能大摇大摆地过去——所以这里把工厂集合整体钉死。
    expect(
      Object.keys(model)
        .filter((name) => /^create/.test(name))
        .sort(),
    ).toEqual([
      'createAnthropicTransport',
      'createCacheAssembler',
      'createChunkTranslator',
      'createDeliveryTracker',
      'createModelClient',
      // 限流闸的工厂：它必须在桶里，否则宿主没办法造出那**一个**要被父运行与派生运行
      // 共用的实例——而共享是这条机制的全部意义。它同样不认识任何端点。
      'createModelRateLimiter',
      'createOpenAITransport',
    ]);
  });

  it('自带的传输层仍然不认识任何端点：没有地址就拒绝装配', () => {
    // 「不含端点实现」这条承诺的实质是**不许有内建的端点**，而不是不许有线上形状的
    // 适配器。所以这条比原来那条更硬：它验的是那份适配器真的一个端点都不知道。
    //
    // **凭证不在这条里**：本地端点不校验凭据，把凭证当必填等于把它们整类挡在门外。
    // 「没凭证时不会去捡环境里那一份」由下一条与 `openai/edge.test.ts` 一起守。
    const thrown = (() => {
      try {
        return model.createOpenAITransport({ baseUrl: '', apiKey: '' });
      } catch (error: unknown) {
        return error;
      }
    })();

    expect(model.isModelError(thrown, 'MODEL_TRANSPORT_UNUSABLE')).toBe(true);
    expect((thrown as Error).message).toContain('baseUrl');
    expect(() => model.createAnthropicTransport({ baseUrl: '', apiKey: '' })).toThrow(
      model.ModelError,
    );
  });

  it('环境变量里恰好有一份配置也不算数——SDK 会去捡它，我们不许', () => {
    // SDK 默认读 OPENAI_API_KEY / OPENAI_BASE_URL。一台配了别的项目的机器上，
    // 那意味着本包会拿着一份谁也没打算给它的凭证去打一个谁也没指定的端点。
    vi.stubEnv('OPENAI_API_KEY', 'not-a-real-key-from-env');
    vi.stubEnv('OPENAI_BASE_URL', 'http://127.0.0.1:1/v1');
    try {
      expect(() => model.createOpenAITransport({ baseUrl: '', apiKey: '' })).toThrow(
        model.ModelError,
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
