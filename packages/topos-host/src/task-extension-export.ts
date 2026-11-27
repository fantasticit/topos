import type { ExtensionEvent } from '@topos/core';
import { modelProjectionOf, uiPresentationOf } from '@topos/core/protocol';
import type { TaskFileEvidence } from './task-file.js';
import { HostError } from './errors.js';

function unsupported(): never {
  throw new HostError(
    'TASK_EXPORT_UNSUPPORTED',
    '该任务包含尚不支持导出的扩展记录。原始任务保持不变，请选择其他任务。',
  );
}

/** 只读已封存呈现；不调用插件、不复制私有载荷或可执行引用。 */
export function exportTaskExtension(event: ExtensionEvent, key: string): TaskFileEvidence[] {
  const model = modelProjectionOf(event.modelProjection);
  const ui = uiPresentationOf(event.uiPresentation);
  if (model === undefined || ui === undefined) {
    return unsupported();
  }
  const texts: string[] = [];
  if (model.kind === 'operation') {
    if (model.operation.kind === 'replace' || model.operation.kind === 'slot') {
      return unsupported();
    }
    for (const block of model.operation.content) {
      if (block.kind !== 'text' && block.kind !== 'reasoning') {
        return unsupported();
      }
      texts.push(block.text);
    }
  }
  if (ui.kind !== 'none') {
    if (ui.kind !== 'descriptor') {
      return unsupported();
    }
    const display = ui.descriptor;
    texts.push(display.title);
    if (display.summary !== undefined) {
      texts.push(display.summary);
    }
    if (display.state !== undefined) {
      texts.push(display.state);
    }
    for (const block of display.blocks ?? []) {
      if (block.kind !== 'text') {
        return unsupported();
      }
      texts.push(block.text);
    }
  }
  const text = [...new Set(texts)].join('\n\n');
  return text === ''
    ? []
    : [{ key: `extension:${key}`, text, ...(event.at === undefined ? {} : { at: event.at }) }];
}
