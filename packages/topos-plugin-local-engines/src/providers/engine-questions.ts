/**
 * **执行方向用户提问 → 平台现成的提问卡（E5）。**
 *
 * Claude 的 AskUserQuestion、Codex 的 `item/tool/requestUserInput` 与扩展服务征询都可能一次带好几
 * 道题；平台的提问卡一次一道，所以逐题出卡、按序作答，任一道没答上（取消、无通道、被撤回）就整次
 * 不算答过，交给调用方按各自协议回「取消 / 拒绝」。卡上的文字全部来自执行方（题干、选项），平台与
 * 本插件不添字。
 *
 * 不另设时限：卡片停着直到用户作答、关掉、停止本轮，或原生侧自行撤回（`signal`）。
 */
import type { InputRequest } from '@topos/core';
import type { PluginSessionAnswer } from '@topos/plugin-node-api';

import type { ProviderPermissionPort } from '../ports.js';

/**
 * 没答上时交还模型的说明。工具结果会上屏，所以只用平台现有句子、不新增：与 core `security/ask.ts`
 * 的 `SITUATIONS`（`cancelled`、`no-channel`、`aborted`）逐字相同。
 */
export const QUESTION_NOT_ANSWERED = Object.freeze({
  cancelled: '用户看到了这个问题，并主动关掉了它，没有作答。',
  unavailable: '当前环境没有可用的提问通道，这个问题没有送达任何人。',
  aborted: '本次运行已被中止，这次提问随之取消。',
});

export interface EngineQuestion {
  readonly prompt: string;
  /** 选项原文；为空即自由作答。 */
  readonly options: readonly string[];
  /** 有选项时是否还允许填选项之外的答案。 */
  readonly allowCustom: boolean;
  readonly multiple: boolean;
  readonly defaultValue?: string | undefined;
}

export type EngineQuestionsOutcome =
  | { readonly kind: 'answered'; readonly answers: readonly (readonly string[])[] }
  | { readonly kind: 'cancelled' | 'unavailable' };

export function inputRequestOf(question: EngineQuestion): InputRequest {
  const choices = question.options.map((label, index) => ({ id: String(index), label }));
  return {
    type: 'input',
    prompt: question.prompt,
    ...(choices.length === 0 ? {} : { choices, allowCustom: question.allowCustom }),
    ...(choices.length > 0 && question.multiple ? { multiple: true } : {}),
    ...(question.defaultValue === undefined ? {} : { defaultValue: question.defaultValue }),
  };
}

/** 作答 → 选中项（或自填答案）的原文；空白当没答。 */
export function answerValues(
  question: EngineQuestion,
  answer: PluginSessionAnswer,
): readonly string[] | undefined {
  if (answer.outcome !== 'answered') {
    return undefined;
  }
  const labelOf = (id: string): string | undefined =>
    Object.hasOwn(question.options, id) ? question.options[Number(id)] : undefined;
  const ids = answer.choiceIds ?? (answer.choiceId === undefined ? [] : [answer.choiceId]);
  const picked = ids.flatMap((id) => {
    const label = labelOf(id);
    return label === undefined ? [] : [label];
  });
  if (picked.length > 0) {
    return picked;
  }
  const value = answer.value?.trim() ?? '';
  return value === '' ? undefined : [value];
}

/** 逐题出卡；端口抛错（失效、归属已失）按无通道收场。 */
export async function askEngineQuestions(
  port: ProviderPermissionPort,
  questions: readonly EngineQuestion[],
  signal: AbortSignal,
): Promise<EngineQuestionsOutcome> {
  const answers: (readonly string[])[] = [];
  for (const question of questions) {
    let reply: PluginSessionAnswer;
    try {
      reply = await port.question(inputRequestOf(question), signal);
    } catch {
      return { kind: 'unavailable' };
    }
    const values = answerValues(question, reply);
    if (values === undefined) {
      return { kind: reply.outcome === 'unavailable' ? 'unavailable' : 'cancelled' };
    }
    answers.push(values);
  }
  return { kind: 'answered', answers };
}
