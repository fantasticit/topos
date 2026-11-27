import { useId, useLayoutEffect } from 'react';
import { windowEdits } from './window-edit-state.js';

/** 在本轮 DOM 提交时上报正文、附件及尚未完成的上传。 */
export function useWindowDraft(text: string | boolean, pendingWrites: number) {
  const id = useId();
  useLayoutEffect(() => {
    windowEdits.update(id, typeof text === 'boolean' ? text : text.length > 0, pendingWrites);
  }, [id, text, pendingWrites]);
  useLayoutEffect(() => () => windowEdits.remove(id), [id]);
}
