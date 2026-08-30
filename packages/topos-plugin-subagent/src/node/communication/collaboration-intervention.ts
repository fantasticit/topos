import type { CollaborationIntent } from './collaboration.js';

const INTENT_LABELS: Readonly<Record<CollaborationIntent, string>> = {
  adjust: '调整任务',
  context: '补充资料',
  progress: '请求阶段报告',
  explain: '请求解释',
  redirect: '停止当前方向',
  coordinate: '协作指令',
};

export function interventionModelTextOf(
  intent: CollaborationIntent,
  body: string,
  messageId?: string,
): string {
  const replyInstruction =
    messageId !== undefined && (intent === 'progress' || intent === 'explain')
      ? [
          '',
          `完成答复后，使用 agent_message 的 send 动作发送给根 Agent，并将 replyTo 设为 ${messageId}。`,
        ]
      : [];
  return [
    `【运行干预 · ${INTENT_LABELS[intent]}】`,
    body,
    '',
    '请先判断这条干预是否与当前任务一致。',
    '若采纳，说明将如何调整后续执行，并立即按新约束继续。',
    '若冲突、无法执行或已来不及影响本次结果，明确说明原因，不要默默忽略。',
    ...replyInstruction,
  ].join('\n');
}
