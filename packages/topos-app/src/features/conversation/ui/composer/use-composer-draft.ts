import { useCallback, useRef, useState, type SetStateAction } from 'react';
import {
  splitDraftAttachments,
  appendAttachments,
} from '@/features/conversation/model/attachments/attachment-text.js';
import {
  readStoredDraft,
  writeStoredDraft,
} from '@/features/conversation/data/composer/draft-storage.js';
import type { Mention } from '@/shared/lib/mention.js';

/**
 * 按工作区与会话保留的草稿；正文与附件沿用同一序列化契约。
 *
 * 内存表是本窗口的事实源，本机存储只是它的镜像（跨重启那一半）：第一次用到某个键时
 * 从存储读回，之后每次改动同步写回，空草稿即删除。
 */
const drafts = new Map<string, string>();

function storedDraft(key: string | undefined): string {
  if (!key) {
    return '';
  }
  let text = drafts.get(key);
  if (text === undefined) {
    text = readStoredDraft(key);
    drafts.set(key, text);
  }
  return text;
}

type DraftValue = ReturnType<typeof splitDraftAttachments>;

function saveDraft(key: string, value: DraftValue): void {
  const text = appendAttachments(value.body, value.attachments);
  drafts.set(key, text);
  writeStoredDraft(key, text);
}

function withAttachment(current: readonly Mention[], mention: Mention): readonly Mention[] {
  return current.some(({ id }) => id === mention.id) ? current : [...current, mention];
}

export function useComposerDraft(key: string | undefined) {
  const [snapshot, setSnapshot] = useState(() => ({
    key,
    value: splitDraftAttachments(storedDraft(key)),
  }));
  const value = snapshot.key === key ? snapshot.value : splitDraftAttachments(storedDraft(key));
  if (snapshot.key !== key) {
    setSnapshot({ key, value });
  }
  const latest = useRef({ key, value });
  latest.current = { key, value };
  const update = useCallback(
    (next: DraftValue) => {
      if (latest.current.key !== key) {
        return;
      }
      latest.current = { key, value: next };
      // 发送可能在同一轮卸载输入承载，不能等下一次 DOM 提交才清空保存值。
      if (key) {
        saveDraft(key, next);
      }
      setSnapshot({ key, value: next });
    },
    [key],
  );
  const setDraft = useCallback(
    (body: string) => update({ ...latest.current.value, body }),
    [update],
  );
  const setAttachments = useCallback(
    (action: SetStateAction<readonly Mention[]>) => {
      const current = latest.current.value;
      update({
        ...current,
        attachments: typeof action === 'function' ? action(current.attachments) : action,
      });
    },
    [update],
  );
  /**
   * **把一份附件落到发起时的那条会话。** 上传是异步的，完成时用户可能已经切走：
   * 仍在这条会话就照常进附件区（返回 `true`）；已经切走就直接写进这条会话的草稿存储
   * （返回 `false`），切回来时它在。`setAttachments` 在切走后会被丢弃——那条守卫防的是
   * 编辑器把新会话的正文写进旧会话，而附件只追加给自己的键，不存在串写。
   */
  const addAttachment = useCallback(
    (mention: Mention): boolean => {
      if (latest.current.key === key) {
        setAttachments((current) => withAttachment(current, mention));
        return true;
      }
      if (key) {
        const stored = splitDraftAttachments(storedDraft(key));
        saveDraft(key, { ...stored, attachments: withAttachment(stored.attachments, mention) });
      }
      return false;
    },
    [key, setAttachments],
  );
  return {
    draft: value.body,
    attachments: value.attachments,
    setDraft,
    setAttachments,
    addAttachment,
  };
}
