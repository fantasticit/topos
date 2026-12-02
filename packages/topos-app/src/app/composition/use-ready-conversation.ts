import { useState } from 'react';

/** 保留同一工作区的已呈现快照，避免把目标的加载空窗交给浏览器绘制。 */
export function useReadyConversation<
  T extends {
    readonly route: string;
    readonly sessionId: string | null;
    readonly workspace?: { readonly id: string } | undefined;
    readonly conversationReady?: boolean | undefined;
  },
>(input: T): { visible: T; pending: boolean } {
  const [visible, setVisible] = useState(input);
  const pending =
    input.conversationReady === false &&
    input.route === 'transcript' &&
    visible.route === 'transcript' &&
    input.workspace !== undefined &&
    visible.workspace?.id === input.workspace.id &&
    visible.sessionId !== null &&
    visible.sessionId !== input.sessionId;
  if (!pending && visible !== input) {
    setVisible(input);
  }
  return { visible: pending ? visible : input, pending };
}
