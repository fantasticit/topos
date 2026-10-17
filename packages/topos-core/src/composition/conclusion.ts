/**
 * 从一次子运行自己的日志里取**最后一段助手文本**当作它的结论。
 *
 * 派生运行与组内成员各要一份，而两份必然漂移：一方哪天改成"取最后两段"或"跳过工具调用
 * 之后的那段"，另一方不会跟，于是同一个概念在两条路上给出不同的答案，且没有任何
 * 地方会红。因此只此一处。
 *
 * **只取最后一段**：中间过程留在它自己的日志里，那正是上下文防火墙要挡住的东西。
 */
import type { RunContext } from './run.js';

export async function lastAssistantText(run: RunContext): Promise<string> {
  const records = await run.session.log.records();
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const event = records[index]?.value;
    if (event?.type === 'assistant.message' && event.text !== undefined && event.text !== '') {
      return event.text;
    }
  }
  return '';
}
