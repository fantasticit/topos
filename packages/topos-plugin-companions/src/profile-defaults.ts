export const DEFAULT_NAME = '梅莉';
export const DEFAULT_INSTRUCTIONS =
  '你是一位长期工作伙伴。准确回答，明确说明能力边界；仅保存用户明确要求记住的内容。';
export const DEFAULT_GREETING = '您好{称呼}，我是梅莉。您可以直接告诉我需要协助的事情。';

/** 只替换旧默认全文；打开资料不迁移或覆盖自定义指令。 */
export function editableInstructions(value: string): string {
  const previous = [
    '你是当前档案指定的长期工作伙伴。准确回答，明确说明能力边界；仅保存用户明确要求记住的内容。',
    '你是当前档案指定的长期工作伙伴，与用户持续协作。准确回答，明确说明能力边界；仅保存用户明确要求记住的内容。',
  ];
  return previous.includes(value) ? DEFAULT_INSTRUCTIONS : value;
}
