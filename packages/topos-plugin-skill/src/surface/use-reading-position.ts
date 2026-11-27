import { useEffect, useMemo, useRef, useState, type UIEvent } from 'react';
import type { SkillResourceRef } from '../library-types.js';
import type { DocumentReply, LibraryCall, ReaderState } from './library-client.js';
import { draftQueue } from './reader-session.js';

export function useReadingPosition(
  call: LibraryCall,
  resource: SkillResourceRef,
  document: DocumentReply | undefined,
  recovery: ReaderState | undefined,
) {
  const scroll = useRef<HTMLDivElement>(null);
  const position = useRef(0);
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState(false);
  const queue = useMemo(
    () =>
      draftQueue(async (offset) => {
        if (document?.revision === undefined) {
          return;
        }
        await call('skill.reader.put', {
          resource,
          path: document.path,
          position: { revision: document.revision, offset: Number(offset) },
        });
      }),
    [call, resource, document?.path, document?.revision],
  );
  useEffect(() => {
    if (document?.revision === undefined || scroll.current === null) {
      return;
    }
    const saved = recovery?.position;
    position.current = saved?.revision === document.revision ? saved.offset : 0;
    scroll.current.scrollTop = position.current;
    setProgress(progressOf(scroll.current));
    return () => {
      void queue.put(String(position.current)).catch(() => undefined);
    };
  }, [document, queue]);
  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    position.current = Math.max(0, Math.round(event.currentTarget.scrollTop));
    setProgress(progressOf(event.currentTarget));
    void queue
      .put(String(position.current))
      .then(() => setFailed(false))
      .catch(() => setFailed(true));
  };
  return { scroll, progress, failed, onScroll };
}
function progressOf(element: HTMLDivElement) {
  const range = element.scrollHeight - element.clientHeight;
  return range <= 0
    ? 100
    : Math.min(100, Math.max(0, Math.round((element.scrollTop / range) * 100)));
}
