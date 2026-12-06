/**
 * **Claude Code 的 AskUserQuestion → 平台提问卡（E5）。**
 *
 * 字段出处是已装 SDK 0.3.333 的 `sdk-tools.d.ts` `AskUserQuestionInput`：`questions[]` 每道有
 * `question`、`options[].label`、`multiSelect`；「其他」由宿主自动提供，所以一律允许自填。作答经
 * `canUseTool` 放行时回填进 `answers`（题干 → 答案；多选按原生约定以逗号分隔），引擎拿到的就是用户
 * 的回答，不再在终端里另问。
 *
 * 没答上（关掉、无通道、本轮被停）一律 `deny` 且不中断本轮，说明用平台现有句子。
 * ExitPlanMode / EnterPlanMode 需要「批准计划 / 改后批准 / 驳回」一类新文字与计划展示，属 B 期，
 * 这里不接（`claude-permission.ts` 照旧拒绝）。
 */
import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk';

import type { ProviderPermissionPort } from '../ports.js';
import {
  QUESTION_NOT_ANSWERED,
  askEngineQuestions,
  type EngineQuestion,
} from './engine-questions.js';
import { record } from './shared.js';

export const CLAUDE_QUESTION_TOOL = 'AskUserQuestion';

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** 形状不对（没有题或题干为空）交回 `undefined`。 */
export function claudeQuestionsOf(input: Record<string, unknown>): EngineQuestion[] | undefined {
  const raw = Array.isArray(input.questions) ? input.questions : [];
  const questions = raw.map((entry): EngineQuestion | undefined => {
    const question = record(entry);
    const prompt = text(question.question);
    if (prompt === undefined) {
      return undefined;
    }
    const options = (Array.isArray(question.options) ? question.options : []).flatMap((option) => {
      const label = text(record(option).label);
      return label === undefined ? [] : [label];
    });
    return { prompt, options, allowCustom: true, multiple: question.multiSelect === true };
  });
  return questions.length === 0 || questions.includes(undefined)
    ? undefined
    : (questions as EngineQuestion[]);
}

export async function askClaudeQuestions(
  port: ProviderPermissionPort | undefined,
  input: Record<string, unknown>,
  signal: AbortSignal,
): Promise<PermissionResult> {
  const questions = claudeQuestionsOf(input);
  if (port === undefined || questions === undefined || !port.owned()) {
    return { behavior: 'deny', message: QUESTION_NOT_ANSWERED.unavailable };
  }
  const outcome = await askEngineQuestions(port, questions, signal);
  if (outcome.kind === 'answered') {
    const answers = Object.fromEntries(
      questions.map((question, index) => [question.prompt, outcome.answers[index]!.join(', ')]),
    );
    return { behavior: 'allow', updatedInput: { ...input, answers } };
  }
  const reason = signal.aborted ? 'aborted' : outcome.kind;
  return { behavior: 'deny', message: QUESTION_NOT_ANSWERED[reason] };
}
