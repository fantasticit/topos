/**
 * **键入时输入框要不要重渲染。**
 *
 * 编辑器自己画字，输入框组件只需要在「它的长相会变」时重渲染：空与非空（发送钮、
 * 推荐语、失败重填入口）、行首斜杠（命令那一档列不列）、光标前的触发符（`/` 与 `@`
 * 清单开不开、针是什么）、以及被 Esc 关掉的那根针。其余字符只更新草稿值，不重渲染
 * 整个输入框——大草稿下每敲一个字都重算一遍工具条与清单是可感知的卡顿。
 *
 * 判据只许在这里有一份：漏掉一样，界面就会停在旧样子。
 */
import { slashAtLineStart, slashNeedle } from '@/features/launchpad/model/index.js';
import { fileNeedle } from '@/shared/lib/file-picker.js';

function draftShape(text: string): readonly unknown[] {
  return [text === '', text.trim() === '', slashAtLineStart(text)];
}

function cursorShape(text: string, dismissedAt: string | undefined): readonly unknown[] {
  return [slashNeedle(text), fileNeedle(text), text === dismissedAt];
}

function sameShape(left: readonly unknown[], right: readonly unknown[]): boolean {
  return left.every((value, index) => value === right[index]);
}

/** 正文从 `previous` 变成 `next` 时输入框的长相会不会变。 */
export function draftChangesRender(previous: string, next: string): boolean {
  return !sameShape(draftShape(previous), draftShape(next));
}

/** 光标前文本从 `previous` 变成 `next` 时清单的开合或针会不会变。 */
export function cursorChangesRender(
  previous: string,
  next: string,
  dismissedAt: string | undefined,
): boolean {
  return !sameShape(cursorShape(previous, dismissedAt), cursorShape(next, dismissedAt));
}
