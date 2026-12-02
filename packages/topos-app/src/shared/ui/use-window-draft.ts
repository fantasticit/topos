import { useId, useLayoutEffect, useRef } from 'react';
import { windowEdits, type NavigationEditOwner } from './window-edit-state.js';

/** 在本轮 DOM 提交时上报正文、附件及尚未完成的上传。 */
export function useWindowDraft(
  text: string | boolean,
  pendingWrites: number,
  navigation?: NavigationEditOwner,
  checkpointId?: string,
) {
  const generatedId = useId();
  const id = checkpointId ?? generatedId;
  const owner = useRef(navigation);
  owner.current = navigation;
  const stamp = useRef({ text, revision: 0 });
  if (stamp.current.text !== text) {
    stamp.current = { text, revision: stamp.current.revision + 1 };
  }
  const revision = stamp.current.revision;
  const proxy = useRef<NavigationEditOwner>({
    active: () => owner.current?.active() === true,
    get preserve() {
      return owner.current?.preserve;
    },
    get discard() {
      return owner.current?.discard;
    },
    get focus() {
      return owner.current?.focus;
    },
  });
  const hasOwner = navigation !== undefined;
  useLayoutEffect(() => {
    windowEdits.update(id, typeof text === 'boolean' ? text : text.length > 0, pendingWrites, {
      revision,
      navigation: hasOwner ? proxy.current : undefined,
    });
  }, [id, text, pendingWrites, revision, hasOwner]);
  useLayoutEffect(() => () => windowEdits.remove(id), [id]);
}
