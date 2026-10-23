/**
 * **接线**：语言提醒真的进了模型请求，而不是躺在源码里没人调（`control/rules/tdd-workflow.md`
 * 的 Wire——本仓出过"有实现、有用例、有导出、全仓零调用者"的事故）。
 *
 * 判据落在**发出去的那次请求**上，不落在"事件写进日志了"：日志里有、请求里没有，
 * 正是这类缺陷最常见的形态。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { LANGUAGE_REMINDER_TEXT } from '@/session/language-reminder';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep, toolStep, userInput } from '../loop/support';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 一次请求里所有 `user` 消息的正文拼起来。 */
function userTextOf(request: { messages?: readonly unknown[] } | undefined): string {
  const messages = (request?.messages ?? []) as readonly {
    role?: string;
    content?: readonly { kind?: string; text?: string }[];
  }[];
  return messages
    .filter((message) => message.role === 'user')
    .flatMap((message) => message.content ?? [])
    .map((block) => (block.kind === 'text' ? (block.text ?? '') : ''))
    .join('\n');
}

describe('语言提醒接进了模型请求', () => {
  it('第一次模型请求里就带着这句提醒', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    await fixture.agent().start({ input: [{ type: 'user.message', text: '开工' }] });

    expect(userTextOf(fixture.transport.requests[0])).toContain(LANGUAGE_REMINDER_TEXT);
  });

  /**
   * **提醒与这一轮的用户消息相邻，排在它前面。**
   *
   * 位置是这条约束的全部意义——它要落在近端，而不是退回成"只在对话开头说过一次"。
   *
   * 实现上它只能在 `agent/pre-step` 写：那是「要改内容的东西」唯一的落点，
   * 而 `agent/request` 那一步请求已经封印、明文禁止再改（"关卡之后开一个后门"）。
   * pre-step 跑在用户输入落盘之前，于是提醒排在用户那句话**前面**。
   *
   * **这个位置反而更好**：提醒与用户原话紧挨着，而用户原话本身就是"用户在用哪门语言"
   * 的样本——规则与样本相邻，比规则孤零零地待在几千 token 之前强得多。
   */
  it('提醒与这一轮的用户消息相邻，排在它前面', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    await fixture.agent().start({ input: [{ type: 'user.message', text: '开工' }] });
    const text = userTextOf(fixture.transport.requests[0]);
    const at = text.indexOf(LANGUAGE_REMINDER_TEXT);

    expect(at).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('开工')).toBeGreaterThan(at);
    // 两者之间除了换行没有别的内容——"相邻"不是"都在里面"。
    expect(text.slice(at + LANGUAGE_REMINDER_TEXT.length, text.indexOf('开工')).trim()).toBe('');
  });

  /**
   * **一轮之内只追一条**，哪怕这一轮走了好几步。
   *
   * 一次运行里每次工具调用都是一步，每步各追一条的话，二十步的运行会在历史里留下
   * 二十条一模一样的提醒——费 token，也让模型看到的历史多出十九条零信息量的消息。
   *
   * **判据必须落在多步的那一轮上**：单步运行里"每步一条"与"每轮一条"的结果完全相同，
   * 拿它当判据的话，把那道闸整个删掉用例照样绿（变异检验实测过，红 0 条）。
   */
  it('一轮走了两步，提醒仍然只有一条', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([{ callId: 'c-1', name: 'Read', input: { path: 'notes.md' } }]),
        textStep('好了。'),
      ],
    });
    fs.writeFileSync(path.join(fixture.workspaceRoot, 'notes.md'), '内容', 'utf8');

    await fixture.agent().start({ input: userInput('读一下') });

    // 第二次请求带着完整历史：那一轮所有的提醒都在里面。
    const text = userTextOf(fixture.transport.requests[1]);
    const occurrences = text.split(LANGUAGE_REMINDER_TEXT).length - 1;

    expect(fixture.transport.requests).toHaveLength(2);
    expect(occurrences).toBe(1);
  });
});
