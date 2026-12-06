/**
 * 输入框里那一下模型选择（P1-c）：要另开会话时先把草稿从本会话取走、交给新会话；
 * 没开成（被离开确认取消、或建会话失败）就原样放回。其余情况照旧只记在本会话。
 *
 * 草稿要**同步**清掉再请求导航：离开确认按「此刻有没有未保存的编辑」决定弹不弹窗，
 * 草稿已经被带走，就不该再问用户要不要放弃它。
 */
import { flushSync } from 'react-dom';
import type { RefObject } from 'react';
import type { ModelSelection } from '@topos/ui/features/models/model/model-selection.js';
import type { Mention } from '@/shared/lib/mention.js';
import { appendAttachments } from '@/features/conversation/model/attachments/attachment-text.js';
import type { ComposerModelSwitch } from './use-composer-model-scope.js';

export interface DraftHandoff {
  readonly text: string;
  restore(): void;
}

export function modelChooser(
  modelSwitch: ComposerModelSwitch | undefined,
  remember: ((next: ModelSelection) => void) | undefined,
  takeDraft: () => DraftHandoff,
): ((next: ModelSelection) => void) | undefined {
  if (modelSwitch === undefined) {
    return remember;
  }
  return (next) => {
    if (!modelSwitch.startsNewSession(next)) {
      remember?.(next);
      return;
    }
    const handoff = takeDraft();
    void modelSwitch.start(next, handoff.text).then(
      (started) => {
        if (!started) {
          handoff.restore();
        }
      },
      () => handoff.restore(),
    );
  };
}

/** 取走输入框里的整份草稿（正文与附件同一序列化），返回放回的办法。 */
export function draftTaker(input: {
  readonly editor: RefObject<{
    clear(): void;
    setText(text: string, references?: boolean): void;
  } | null>;
  /** 取走那一刻的草稿。键入不一定重渲染，所以不能用渲染时捕获的值。 */
  readonly read: () => { readonly body: string; readonly attachments: readonly Mention[] };
  readonly setDraft: (body: string) => void;
  readonly setAttachments: (attachments: readonly Mention[]) => void;
}): () => DraftHandoff {
  return () => {
    const { body, attachments } = input.read();
    const serialized = appendAttachments(body, attachments);
    flushSync(() => {
      input.editor.current?.clear();
      input.setDraft('');
      input.setAttachments([]);
    });
    return {
      text: serialized,
      restore: () => {
        input.setAttachments(attachments);
        input.editor.current?.setText(body, true);
        input.setDraft(body);
      },
    };
  };
}
