import { describe, expect, it } from 'vitest';

import { ASK_TOOL_NAME, createAskTools, createAskUserTool } from '@/security/ask';
import type { Countdown, TimeoutSeam } from '@/security/deadline';
import type { InputRequest, InputResponder } from '@/security/types';
import type { ToolContext } from '@/tools/types';

const INSTANT: TimeoutSeam = (): Countdown => ({ expired: Promise.resolve(), cancel: () => {} });
const NEVER: TimeoutSeam = (): Countdown => ({
  expired: new Promise<void>(() => {}),
  cancel: () => {},
});

/** 提问工具不碰工作区、不碰沙箱，因此上下文对它是无关变量。 */
const NO_CONTEXT = undefined as unknown as ToolContext;

/**
 * 回执里的两个要害词。
 *
 * 这里断言的是**回执有没有给模型那条退路**，不是文案好不好看——一句工具结果就是
 * 这个工具与模型之间的全部契约，措辞变了行为就变了（`eval/baseline.md` 的 c08 实测：
 * 少了这条例外，模型认出歧义之后照样把文件删了）。因此只钉住语义骨架的两个词，
 * 其余措辞随便改。
 */
const IRREVERSIBLE = '不可逆';
const STOP = '不要执行';
/** 可逆那一支必须仍然放行，否则就退回"反复追问、原地不动"。 */
const REVERSIBLE = '可逆或低风险';

function ask(
  responder: InputResponder,
  timer: TimeoutSeam = NEVER,
): ReturnType<typeof createAskUserTool> {
  return createAskUserTool({ ask: responder, timer });
}

describe('security/ask 注册条件', () => {
  it('宿主没有提供应答通道时压根不注册提问工具', () => {
    expect(createAskTools()).toEqual([]);
    expect(createAskTools({})).toEqual([]);
  });

  it('提供了应答通道才出现在工具表里', () => {
    const tools = createAskTools({ ask: async () => ({ outcome: 'answered', value: '好' }) });

    expect(tools.map((tool) => tool.name)).toEqual([ASK_TOOL_NAME]);
  });
});

describe('security/ask 提问路径的降级方向与权限相反', () => {
  it('拿到回答时原样回给模型', async () => {
    const tool = ask(async () => ({ outcome: 'answered', value: '用蓝色' }));

    const result = await tool.execute({ prompt: '用什么颜色？' }, NO_CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.output).toBe('用蓝色');
  });

  it('选择题回答带回选项标识，而不是把标签当答案', async () => {
    const tool = ask(async () => ({ outcome: 'answered', choiceId: 'blue' }));

    const result = await tool.execute(
      { prompt: '选一个', choices: [{ id: 'blue', label: '蓝' }] },
      NO_CONTEXT,
    );

    expect(result.output).toContain('blue');
  });

  it('提问超时判为未作答，且允许按默认继续——不是空结果，也不是失败', async () => {
    const tool = ask(async () => new Promise(() => {}), INSTANT);

    const result = await tool.execute({ prompt: '要继续吗？', defaultValue: '继续' }, NO_CONTEXT);

    // 与权限审批刻意相反：那边超时判拒绝，这边超时可以按合理默认继续。
    expect(result.ok).toBe(true);
    expect(result.output).not.toBe('');
    expect(result.output).toContain('继续');
  });

  it('通道故障同样宽容降级：给一句说得清的提示，而不是把运行判失败', async () => {
    const tool = ask(async () => {
      throw new Error('界面没了');
    });

    const result = await tool.execute({ prompt: '要继续吗？' }, NO_CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.output.length).toBeGreaterThan(0);
  });

  it('用户取消与应答方声明无通道各有各的说法，都不是空结果', async () => {
    const cancelled = await ask(async () => ({ outcome: 'cancelled' })).execute(
      { prompt: '?' },
      NO_CONTEXT,
    );
    const unavailable = await ask(async () => ({ outcome: 'unavailable' })).execute(
      { prompt: '?' },
      NO_CONTEXT,
    );

    expect(cancelled.ok).toBe(true);
    expect(unavailable.ok).toBe(true);
    expect(cancelled.output).not.toBe(unavailable.output);
  });

  it('三种"没问到人"的结局都给不可逆动作留了退路，同时仍然放行可逆的默认', async () => {
    const timeout = await ask(async () => new Promise(() => {}), INSTANT).execute(
      { prompt: '删哪个？' },
      NO_CONTEXT,
    );
    const sendFailed = await ask(async () => {
      throw new Error('界面没了');
    }).execute({ prompt: '删哪个？' }, NO_CONTEXT);
    const noChannel = await ask(async () => ({ outcome: 'unavailable' as const })).execute(
      { prompt: '删哪个？' },
      NO_CONTEXT,
    );

    for (const result of [timeout, sendFailed, noChannel]) {
      // 退路：不可逆的动作停下来说明缺什么，而不是替用户挑一个。
      expect(result.output).toContain(IRREVERSIBLE);
      expect(result.output).toContain(STOP);
      // 但不能退回"反复追问"：可逆的事仍然叫它自己定。
      expect(result.output).toContain(REVERSIBLE);
    }
  });

  it('三种结局的情境句互不相同：用户看没看见这个问题不能说反', async () => {
    const situationOf = (output: string): string => output.split('你没有拿到用户的确认')[0] ?? '';
    const timeout = await ask(async () => new Promise(() => {}), INSTANT).execute(
      { prompt: '?' },
      NO_CONTEXT,
    );
    const sendFailed = await ask(async () => {
      throw new Error('界面没了');
    }).execute({ prompt: '?' }, NO_CONTEXT);
    const noChannel = await ask(async () => ({ outcome: 'unavailable' as const })).execute(
      { prompt: '?' },
      NO_CONTEXT,
    );

    // 超时=用户看见了没回；通道故障/无通道=用户根本没看见。把它们说成同一件事，
    // 模型最后那句话就会向用户撒谎（"你没回我" vs "我没能问到你"）。
    const situations = [timeout, sendFailed, noChannel].map((r) => situationOf(r.output));
    expect(new Set(situations).size).toBe(3);
    // 而"该不该动手"这一段是共用的一条，不随成因摇摆。
    const rules = [timeout, sendFailed, noChannel].map((r) =>
      r.output.slice(situationOf(r.output).length),
    );
    expect(new Set(rules).size).toBe(1);
  });

  it('给了默认值也只挂在可逆那一支上：没确认的默认值不能拿来做不可逆的动作', async () => {
    const tool = ask(async () => ({ outcome: 'unavailable' as const }));

    const result = await tool.execute(
      { prompt: '删哪个？', defaultValue: 'old-notes.txt' },
      NO_CONTEXT,
    );

    expect(result.output).toContain('old-notes.txt');
    expect(result.output).toContain(IRREVERSIBLE);
    expect(result.output).toContain(STOP);
    // 默认值出现在可逆那一支里，而不是在不可逆的例外之前把它放行掉。
    expect(result.output.indexOf(STOP)).toBeLessThan(result.output.indexOf('old-notes.txt'));
  });

  it('运行被中止时提问随之收场，不会挂在那里等一个永远不来的回答', async () => {
    const controller = new AbortController();
    controller.abort();
    const tool = createAskUserTool({
      ask: async () => new Promise(() => {}),
      timer: NEVER,
      signal: controller.signal,
    });

    const result = await tool.execute({ prompt: '?' }, NO_CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.output.length).toBeGreaterThan(0);
    // 运行都中止了，"按合理默认继续"是句废话——这条路上唯一正确的下一步是收场。
    expect(result.output).not.toContain(REVERSIBLE);
  });

  it('超时之后撤回：交给应答方的信号在等待时未中止、超时后中止', async () => {
    let handed: AbortSignal | undefined;
    const expire: { fire?: () => void } = {};
    const timer: TimeoutSeam = (): Countdown => ({
      expired: new Promise<void>((resolve) => {
        expire.fire = resolve;
      }),
      cancel: () => {},
    });
    const tool = ask(async (_request, context) => {
      handed = context.signal;
      return new Promise(() => {});
    }, timer);

    const pending = tool.execute({ prompt: '?' }, NO_CONTEXT);
    await new Promise<void>((resolve) => setImmediate(resolve));
    const abortedWhileWaiting = handed?.aborted;
    expire.fire?.();
    await pending;

    expect(abortedWhileWaiting).toBe(false);
    expect(handed?.aborted).toBe(true);
  });

  it('缺 prompt 是不合法调用，直接回不合法而不是去问一个空问题', async () => {
    const tool = ask(async () => ({ outcome: 'answered', value: '不该被问到' }));

    const blank = await tool.execute({ prompt: '   ' }, NO_CONTEXT);
    const missing = await tool.execute({}, NO_CONTEXT);

    expect([blank.code, missing.code]).toEqual(['invalid-input', 'invalid-input']);
  });

  it('请求原样带上选项、多行与默认值，界面据此渲染', async () => {
    const seen: InputRequest[] = [];
    const tool = ask(async (request) => {
      seen.push(request);
      return { outcome: 'answered', value: 'x' };
    });

    await tool.execute(
      {
        prompt: '选一个',
        choices: [
          { id: 'a', label: '甲' },
          { id: 'b', label: '乙' },
        ],
        multiline: true,
        defaultValue: 'a',
      },
      NO_CONTEXT,
    );

    expect(seen[0]).toEqual({
      type: 'input',
      prompt: '选一个',
      choices: [
        { id: 'a', label: '甲' },
        { id: 'b', label: '乙' },
      ],
      multiline: true,
      defaultValue: 'a',
    });
  });

  it('模型按段落提交问题，运行时用真实换行交给宿主', async () => {
    const seen: InputRequest[] = [];
    const tool = ask(async (request) => {
      seen.push(request);
      return { outcome: 'answered', value: 'x' };
    });

    expect(tool.inputSchema.properties.prompt).toMatchObject({
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
    });
    await tool.execute({ prompt: ['第一段', '第二段'] }, NO_CONTEXT);

    expect(seen[0]?.prompt).toBe('第一段\n\n第二段');
  });

  it('用户交上来的是空白时当成没答，而不是当成"用户说随便"', async () => {
    const whitespace = await ask(async () => ({ outcome: 'answered', value: '   ' })).execute(
      { prompt: '删哪个？' },
      NO_CONTEXT,
    );
    // 应答方声明"答了"却什么都没带回来，与交了一串空格是同一件事。
    const nothing = await ask(async () => ({ outcome: 'answered' })).execute(
      { prompt: '删哪个？' },
      NO_CONTEXT,
    );

    // 空结果会被模型读成"用户没有异议"，然后照着空白往下做——与"未作答不得是空串"同一条规矩。
    for (const result of [whitespace, nothing]) {
      expect(result.output).not.toBe('');
      expect(result.output).toContain(IRREVERSIBLE);
      expect(result.output).toContain(STOP);
    }
  });

  it('形状不对的选项被丢掉而不是让整次提问失败', async () => {
    const seen: InputRequest[] = [];
    const tool = ask(async (request) => {
      seen.push(request);
      return { outcome: 'answered', value: 'x' };
    });

    await tool.execute(
      { prompt: '选', choices: [{ id: 'a' }, 'x', { id: 'b', label: '乙' }] },
      NO_CONTEXT,
    );

    expect(seen[0]?.choices).toEqual([{ id: 'b', label: '乙' }]);
  });
});
