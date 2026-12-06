/**
 * E5：执行方向用户提问 → 平台提问卡。断言落在出了几张卡、卡的形状（选项、多选、自填、链接）与
 * 交回引擎的答复上：
 *  - Claude AskUserQuestion：逐题出卡，答案按题干回填；关掉 / 撤回 / 无通道 → deny、不中断本轮；
 *  - Codex requestUserInput：按题号回填 `answers`；没答上回空 `answers`；带密文的题不出卡；
 *  - Codex 扩展服务征询：链接档与表单档（字符串、枚举、数字）出卡；布尔字段整次 decline；
 *    取消回 cancel；原生侧撤回后不回复。
 */
import { describe, expect, it, vi } from 'vitest';

import { askClaudeQuestions } from '@/providers/claude-questions.js';
import type { CodexServerRequest } from '@/providers/codex-host.js';
import { codexServerRequests } from '@/providers/codex-permission.js';
import { QUESTION_NOT_ANSWERED } from '@/providers/engine-questions.js';
import {
  fakePermissionPort,
  type FakePermissionPort,
} from '@test/fixtures/engine/fake-permission-port.js';

const CLAUDE_INPUT = {
  questions: [
    {
      question: '用哪种格式？',
      header: '格式',
      options: [
        { label: '甲', description: '说明甲' },
        { label: '乙', description: '说明乙' },
      ],
      multiSelect: false,
    },
    {
      question: '要哪些功能？',
      header: '功能',
      options: [{ label: '丙' }, { label: '丁' }, { label: '戊' }],
      multiSelect: true,
    },
  ],
};

async function nthQuestion(port: FakePermissionPort, count: number) {
  await vi.waitFor(() => expect(port.questions).toHaveLength(count));
  return port.questions[count - 1]!;
}

describe('Claude AskUserQuestion', () => {
  it('逐题出卡：选项、多选、允许自填；答案按题干回填，多选以逗号分隔', async () => {
    const port = fakePermissionPort();
    const result = askClaudeQuestions(port, CLAUDE_INPUT, new AbortController().signal);

    const first = await nthQuestion(port, 1);
    expect(first.request).toEqual({
      type: 'input',
      prompt: '用哪种格式？',
      choices: [
        { id: '0', label: '甲' },
        { id: '1', label: '乙' },
      ],
      allowCustom: true,
    });
    first.settle({ outcome: 'answered', choiceId: '1', value: '乙' });
    const second = await nthQuestion(port, 2);
    expect(second.request).toMatchObject({ multiple: true, allowCustom: true });
    second.settle({ outcome: 'answered', choiceIds: ['0', '2'], value: '丙、戊' });

    await expect(result).resolves.toEqual({
      behavior: 'allow',
      updatedInput: {
        ...CLAUDE_INPUT,
        answers: { '用哪种格式？': '乙', '要哪些功能？': '丙, 戊' },
      },
    });
  });

  it('自填答案原样回填', async () => {
    const port = fakePermissionPort();
    const input = { questions: [CLAUDE_INPUT.questions[0]] };
    const result = askClaudeQuestions(port, input, new AbortController().signal);
    (await nthQuestion(port, 1)).settle({ outcome: 'answered', value: '都不要' });
    await expect(result).resolves.toMatchObject({
      updatedInput: { answers: { '用哪种格式？': '都不要' } },
    });
  });

  it.each([
    ['关掉', { outcome: 'cancelled' as const }, QUESTION_NOT_ANSWERED.cancelled],
    ['无通道', { outcome: 'unavailable' as const }, QUESTION_NOT_ANSWERED.unavailable],
    ['空白', { outcome: 'answered' as const, value: '  ' }, QUESTION_NOT_ANSWERED.cancelled],
  ])('%s：deny 且不中断本轮，后面的题不再出卡', async (_label, reply, message) => {
    const port = fakePermissionPort();
    const result = askClaudeQuestions(port, CLAUDE_INPUT, new AbortController().signal);
    (await nthQuestion(port, 1)).settle(reply);
    await expect(result).resolves.toEqual({ behavior: 'deny', message });
    expect(port.questions).toHaveLength(1);
  });

  it('SDK 撤回：卡片随信号撤回，deny 说明本轮已中止', async () => {
    const port = fakePermissionPort();
    const controller = new AbortController();
    const result = askClaudeQuestions(port, CLAUDE_INPUT, controller.signal);
    const first = await nthQuestion(port, 1);
    controller.abort();
    expect(first.signal.aborted).toBe(true);
    await expect(result).resolves.toEqual({
      behavior: 'deny',
      message: QUESTION_NOT_ANSWERED.aborted,
    });
  });

  it('没有端口、会话不归本插件、端口抛错：deny，按无通道', async () => {
    const signal = new AbortController().signal;
    await expect(askClaudeQuestions(undefined, CLAUDE_INPUT, signal)).resolves.toEqual({
      behavior: 'deny',
      message: QUESTION_NOT_ANSWERED.unavailable,
    });
    const unowned = fakePermissionPort();
    unowned.owner = false;
    await expect(askClaudeQuestions(unowned, CLAUDE_INPUT, signal)).resolves.toMatchObject({
      behavior: 'deny',
    });
    const failing = fakePermissionPort();
    failing.failure = new Error('gone');
    await expect(askClaudeQuestions(failing, CLAUDE_INPUT, signal)).resolves.toEqual({
      behavior: 'deny',
      message: QUESTION_NOT_ANSWERED.unavailable,
    });
    expect(unowned.questions).toEqual([]);
  });
});

function codexRequest(
  method: string,
  params: Record<string, unknown>,
  permission: FakePermissionPort | undefined,
  signal = new AbortController().signal,
): CodexServerRequest {
  return {
    generation: 1,
    id: 7,
    method,
    params,
    threadId: 'th',
    turnId: 'tu',
    cwd: '/ws',
    permission,
    signal,
  };
}

const USER_INPUT = 'item/tool/requestUserInput';
const ELICITATION = 'mcpServer/elicitation/request';

describe('Codex requestUserInput', () => {
  const handler = codexServerRequests();
  const params = {
    isBlocking: true,
    itemId: 'i',
    threadId: 'th',
    turnId: 'tu',
    questions: [
      {
        id: 'q1',
        header: '格式',
        question: '用哪种格式？',
        isOther: false,
        options: [
          { label: '甲', description: '' },
          { label: '乙', description: '' },
        ],
      },
      { id: 'q2', header: '名称', question: '叫什么名字？', options: null },
    ],
  };

  it('逐题出卡，按题号回填', async () => {
    const port = fakePermissionPort();
    const answer = handler(codexRequest(USER_INPUT, params, port));
    const first = await nthQuestion(port, 1);
    expect(first.request).toMatchObject({ prompt: '用哪种格式？', allowCustom: false });
    first.settle({ outcome: 'answered', choiceId: '0', value: '甲' });
    const second = await nthQuestion(port, 2);
    expect(second.request).toEqual({ type: 'input', prompt: '叫什么名字？' });
    second.settle({ outcome: 'answered', value: '示例' });
    await expect(answer).resolves.toEqual({
      result: { answers: { q1: { answers: ['甲'] }, q2: { answers: ['示例'] } } },
    });
  });

  it('关掉：空 answers', async () => {
    const port = fakePermissionPort();
    const answer = handler(codexRequest(USER_INPUT, params, port));
    (await nthQuestion(port, 1)).settle({ outcome: 'cancelled' });
    await expect(answer).resolves.toEqual({ result: { answers: {} } });
  });

  it('带密文的题：不出卡，空 answers', async () => {
    const port = fakePermissionPort();
    const secret = { ...params, questions: [{ ...params.questions[1], isSecret: true }] };
    await expect(handler(codexRequest(USER_INPUT, secret, port))).resolves.toEqual({
      result: { answers: {} },
    });
    expect(port.questions).toEqual([]);
  });

  it('原生侧撤回：收卡，不回复', async () => {
    const port = fakePermissionPort();
    const controller = new AbortController();
    const answer = handler(codexRequest(USER_INPUT, params, port, controller.signal));
    await nthQuestion(port, 1);
    controller.abort();
    await expect(answer).resolves.toBeUndefined();
  });

  it('没有端口：照旧按协议答复，不出卡', async () => {
    await expect(handler(codexRequest(USER_INPUT, params, undefined))).resolves.toHaveProperty(
      'error',
    );
  });
});

describe('Codex 扩展服务征询', () => {
  const handler = codexServerRequests();
  const form = (properties: Record<string, unknown>) => ({
    serverName: 's',
    threadId: 'th',
    turnId: 'tu',
    mode: 'form',
    message: '请补充信息',
    requestedSchema: { type: 'object', properties },
  });

  it('链接档：出带链接的卡；完成 → accept，取消 → cancel', async () => {
    const params = {
      serverName: 's',
      threadId: 'th',
      turnId: 'tu',
      mode: 'url',
      message: '请在页面完成授权',
      url: 'http://127.0.0.1:4801/auth',
      elicitationId: 'e',
    };
    for (const [reply, action] of [
      [{ outcome: 'answered' as const, value: '' }, 'accept'],
      [{ outcome: 'cancelled' as const }, 'cancel'],
    ] as const) {
      const port = fakePermissionPort();
      const answer = handler(codexRequest(ELICITATION, params, port));
      const card = await nthQuestion(port, 1);
      expect(card.request).toEqual({
        type: 'input',
        prompt: '请在页面完成授权',
        url: 'http://127.0.0.1:4801/auth',
      });
      card.settle(reply);
      await expect(answer).resolves.toEqual({ result: { action } });
    }
  });

  it('表单档：字符串、枚举与整数字段逐个出卡，答复按字段类型回填', async () => {
    const port = fakePermissionPort();
    const answer = handler(
      codexRequest(
        ELICITATION,
        form({
          name: { type: 'string', title: '名称' },
          level: { type: 'string', enum: ['low', 'high'], enumNames: ['低', '高'] },
          count: { type: 'integer', title: '数量', default: 3 },
        }),
        port,
      ),
    );
    const name = await nthQuestion(port, 1);
    expect(name.request).toEqual({ type: 'input', prompt: '请补充信息\n名称' });
    name.settle({ outcome: 'answered', value: '示例' });
    const level = await nthQuestion(port, 2);
    expect(level.request).toMatchObject({
      choices: [
        { id: '0', label: '低' },
        { id: '1', label: '高' },
      ],
      allowCustom: false,
    });
    level.settle({ outcome: 'answered', choiceId: '1', value: '高' });
    const count = await nthQuestion(port, 3);
    expect(count.request).toMatchObject({ defaultValue: '3' });
    count.settle({ outcome: 'answered', value: '5' });
    await expect(answer).resolves.toEqual({
      result: { action: 'accept', content: { name: '示例', level: 'high', count: 5 } },
    });
  });

  it('数字字段答的不是数：decline', async () => {
    const port = fakePermissionPort();
    const answer = handler(codexRequest(ELICITATION, form({ n: { type: 'number' } }), port));
    (await nthQuestion(port, 1)).settle({ outcome: 'answered', value: '很多' });
    await expect(answer).resolves.toEqual({ result: { action: 'decline' } });
  });

  it('含布尔字段（B 期）：整次 decline，不出卡', async () => {
    const port = fakePermissionPort();
    const params = form({ name: { type: 'string' }, ok: { type: 'boolean' } });
    await expect(handler(codexRequest(ELICITATION, params, port))).resolves.toEqual({
      result: { action: 'decline' },
    });
    expect(port.questions).toEqual([]);
  });
});
