import { parseGenUiDocument } from './schema.js';
import type { GenUiDocument } from './types.js';

export interface GenUiPanel {
  readonly id: string;
  readonly document: GenUiDocument;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** 运行中止通知可以先于批次落盘；以日志中的调用/结果配对判定是否仍需补读。 */
export function pendingGenUiCallsOf(records: readonly unknown[]): readonly string[] {
  const pending = new Set<string>();
  for (const stored of records) {
    const event = record(record(stored).value);
    if (event.type === 'assistant.message' && Array.isArray(event.toolCalls)) {
      for (const raw of event.toolCalls) {
        const call = record(raw);
        if (call.name === 'genui_render' && typeof call.callId === 'string') {
          pending.add(call.callId);
        }
      }
    }
    if (event.type === 'tool.result' && typeof event.callId === 'string') {
      pending.delete(event.callId);
    }
  }
  return [...pending];
}

/** 输入和成功结果都已落盘才出现；不绕开工具失败或自行合成模型历史。 */
export function panelsOf(records: readonly unknown[], callId?: string): readonly GenUiPanel[] {
  const calls = new Map<string, unknown>();
  const panels = new Map<string, GenUiPanel>();
  for (const stored of records) {
    const event = record(record(stored).value);
    if (event.type === 'assistant.message' && Array.isArray(event.toolCalls)) {
      for (const raw of event.toolCalls) {
        const call = record(raw);
        if (call.name === 'genui_render' && typeof call.callId === 'string') {
          calls.set(call.callId, record(call.input).document);
        }
      }
    }
    const isResult =
      event.type === 'tool.result' && event.name === 'genui_render' && event.isError !== true;
    if (
      isResult &&
      typeof event.callId === 'string' &&
      (callId === undefined || event.callId === callId)
    ) {
      try {
        const document = parseGenUiDocument(calls.get(event.callId) ?? event.output);
        panels.set(event.callId, { id: event.callId, document });
        if (panels.size > 20) {
          panels.delete(panels.keys().next().value as string);
        }
      } catch {
        // 老版本或坏数据保留在原工具行，不把一份坏界面当成整个侧栏失败。
      }
      calls.delete(event.callId);
    }
  }
  return [...panels.values()];
}
