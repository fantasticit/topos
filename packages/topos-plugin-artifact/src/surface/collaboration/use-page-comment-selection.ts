import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

import {
  commentSelectionOf,
  postCommentCommand,
  type CommentSelection,
} from './comment-selection.js';

export function usePageCommentSelection(
  frame: RefObject<HTMLIFrameElement | null>,
  nonce: string,
  html: string,
  enabled: boolean,
) {
  const [selection, setSelection] = useState<CommentSelection | null>(null);
  const [hover, setHover] = useState<CommentSelection | null>(null);
  const [located, setLocated] = useState<CommentSelection | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const listener = (event: MessageEvent): void => {
      const source = frame.current?.contentWindow;
      if (source === undefined || source === null) {
        return;
      }
      const data = event.data as { channel?: unknown; nonce?: unknown; type?: unknown } | null;
      if (
        event.source !== source ||
        data?.channel !== 'topos-page-comment' ||
        data.nonce !== nonce
      ) {
        return;
      }
      if (data.type === 'clear') {
        setSelection(null);
        setHover(null);
        return;
      }
      if (data.type === 'hover-clear') {
        setHover(null);
        return;
      }
      if (data.type === 'located') {
        const next = commentSelectionOf(event, source, nonce, html, 'located');
        if (next !== null) {
          setLocated(next);
          if (timer.current !== undefined) {
            clearTimeout(timer.current);
          }
          timer.current = setTimeout(() => setLocated(null), 1600);
        }
        return;
      }
      if (!enabled) {
        return;
      }
      if (data.type === 'hover') {
        setHover(commentSelectionOf(event, source, nonce, html, 'hover'));
      } else if (data.type === 'selection') {
        setSelection(commentSelectionOf(event, source, nonce, html));
      }
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [frame, nonce, html, enabled]);
  useEffect(() => {
    postCommentCommand(frame.current, nonce, 'set-mode', undefined, enabled);
    if (!enabled) {
      setSelection(null);
      setHover(null);
      setLocated(null);
    }
  }, [frame, nonce, enabled]);
  useEffect(
    () => () => {
      if (timer.current !== undefined) {
        clearTimeout(timer.current);
      }
    },
    [],
  );
  const sync = useCallback(() => {
    postCommentCommand(frame.current, nonce, 'set-mode', undefined, enabled);
  }, [frame, nonce, enabled]);
  const clear = useCallback(() => {
    postCommentCommand(frame.current, nonce, 'clear');
    setSelection(null);
    setHover(null);
    setLocated(null);
  }, [frame, nonce]);
  const locate = useCallback(
    (nodeId: string) => {
      postCommentCommand(frame.current, nonce, 'locate', nodeId);
    },
    [frame, nonce],
  );
  return { selection, hover, located, sync, clear, locate };
}
