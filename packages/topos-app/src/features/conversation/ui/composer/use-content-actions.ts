import type { RefObject } from 'react';
import { useFolderPickerWithError } from '@/shared/ui/FolderPickerProvider.js';
import { canPickFolderPath, pickFolderPath } from '@/platform/desktop/pick-folder.js';
import type { ComposerEditorHandle } from './ComposerEditor.js';

/** 内容动作在当前光标插入引用，不覆盖既有草稿或更改工作区。 */
export function useContentActions(
  editor: RefObject<ComposerEditorHandle | null>,
  onOpenFiles: (() => void) | undefined,
  onRefused: (message: string) => void,
) {
  const provided = useFolderPickerWithError();
  const pick =
    provided ??
    (canPickFolderPath(window) ? () => pickFolderPath(window, { onFailure: 'throw' }) : undefined);
  return {
    onAddFiles:
      onOpenFiles === undefined
        ? undefined
        : () => {
            const ticket = editor.current?.captureInput();
            onOpenFiles();
            if (ticket) {
              editor.current?.applyInput(ticket, '@');
            }
            editor.current?.focus();
          },
    onAddFolder:
      pick === undefined
        ? undefined
        : async () => {
            const ticket = editor.current?.captureInput();
            if (!ticket) {
              return;
            }
            try {
              const path = await pick();
              if (
                path !== undefined &&
                !editor.current?.applyInput(ticket, `\n引用文件夹：${JSON.stringify(path)}\n`)
              ) {
                onRefused('草稿已变化，请重新选择要引用的文件夹。');
              }
            } catch (cause) {
              onRefused(cause instanceof Error ? cause.message : '无法选择文件夹，请重试。');
            }
            editor.current?.focus();
          },
  };
}
