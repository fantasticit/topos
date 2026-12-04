import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { ComposerAddress } from './composer-address.js';
import type { ComposerEditorHandle } from './ComposerEditor.js';

/** 凭证插入与原表单提交共享一次渲染，避免空草稿忙态被旧闭包误判为停止。 */
export function useComposerInputPort(input: {
  address: ComposerAddress;
  attachments: readonly unknown[];
  editor: RefObject<ComposerEditorHandle | null>;
  form: RefObject<HTMLFormElement | null>;
  submissions: RefObject<number>;
  locked: boolean;
  replacing: boolean;
  canSubmit: boolean;
}) {
  const { address, editor, form, submissions, locked, canSubmit, replacing } = input;
  const latestAttachments = useRef(input.attachments);
  const capturedAttachments = useRef<readonly unknown[] | undefined>(undefined);
  latestAttachments.current = input.attachments;
  const pendingFocus = useRef(false);
  useLayoutEffect(() => {
    if (!replacing && pendingFocus.current) {
      pendingFocus.current = false;
      editor.current?.focus('selection');
    }
  }, [replacing, editor]);
  useEffect(
    () =>
      address.bindInput?.({
        captureInput: () => {
          capturedAttachments.current = latestAttachments.current;
          return locked ? null : (editor.current?.captureInput() ?? null);
        },
        applyInput: (ticket, text) => {
          let accepted = false;
          flushSync(() => {
            accepted =
              !locked &&
              capturedAttachments.current === latestAttachments.current &&
              (editor.current?.applyInput(ticket, text) ?? false);
          });
          if (accepted) {
            pendingFocus.current = replacing;
            if (!replacing) {
              editor.current?.focus('selection');
            }
          }
          return accepted;
        },
        submitInput: (ticket, text) => {
          if (
            locked ||
            !canSubmit ||
            !form.current?.isConnected ||
            capturedAttachments.current !== latestAttachments.current
          ) {
            return { applied: false, accepted: false };
          }
          let accepted = false;
          flushSync(() => {
            accepted = editor.current?.applyInput(ticket, text) ?? false;
          });
          if (!accepted) {
            return { applied: false, accepted: false };
          }
          const before = submissions.current;
          form.current?.requestSubmit();
          if (submissions.current === before) {
            pendingFocus.current = replacing;
            if (!replacing) {
              editor.current?.focus('selection');
            }
          }
          return { applied: true, accepted: submissions.current !== before };
        },
      }),
    [address, editor, form, submissions, locked, canSubmit, replacing],
  );
}
