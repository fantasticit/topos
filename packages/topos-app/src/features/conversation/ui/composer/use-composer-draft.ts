import { useCallback, useRef, useState, type SetStateAction } from 'react';
import {
  splitDraftAttachments,
  appendAttachments,
} from '@/features/conversation/model/attachments/attachment-text.js';
import type { Mention } from '@/shared/lib/mention.js';

/** 只在当前窗口内按工作区与会话保留；正文与附件沿用同一序列化契约。 */
const drafts = new Map<string, string>();
export function useComposerDraft(key: string | undefined) {
  const [value, setValue] = useState(() =>
    splitDraftAttachments(key ? (drafts.get(key) ?? '') : ''),
  );
  const latest = useRef(value);
  const update = useCallback(
    (next: typeof value) => {
      latest.current = next;
      // 发送可能在同一轮卸载输入承载，不能等下一次 DOM 提交才清空保存值。
      if (key) {
        const text = appendAttachments(next.body, next.attachments);
        if (text) {
          drafts.set(key, text);
        } else {
          drafts.delete(key);
        }
      }
      setValue(next);
    },
    [key],
  );
  const setDraft = useCallback((body: string) => update({ ...latest.current, body }), [update]);
  const setAttachments = useCallback(
    (action: SetStateAction<readonly Mention[]>) => {
      const current = latest.current;
      update({
        ...current,
        attachments: typeof action === 'function' ? action(current.attachments) : action,
      });
    },
    [update],
  );
  return { draft: value.body, attachments: value.attachments, setDraft, setAttachments };
}
