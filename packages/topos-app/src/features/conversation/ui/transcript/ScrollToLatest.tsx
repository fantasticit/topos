import { Button } from 'antd';
import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  followPinned,
  pinToBottom,
  watchPinned,
} from '@/features/conversation/ui/transcript/scroll-pin.js';
import styles from '@/features/conversation/ui/transcript/scroll-to-latest.module.css';

export function ScrollToLatest(props: {
  readonly pane: HTMLElement | null;
  readonly stickKey?: number | string;
}) {
  const [pinned, setPinned] = useState(true);
  const pinnedRef = useRef(true);
  const pane = props.pane;
  useEffect(() => {
    if (pane === null) {
      pinnedRef.current = true;
      setPinned(true);
      return undefined;
    }
    return watchPinned(pane, (next) => {
      pinnedRef.current = next;
      setPinned(next);
    });
  }, [pane]);
  useEffect(() => {
    if (pane === null) {
      return;
    }
    const next = followPinned(pane, pinnedRef.current);
    pinnedRef.current = next;
    setPinned(next);
  }, [props.stickKey, pane]);
  if (pane === null || pinned) {
    return null;
  }
  return (
    <Button
      type="default"
      shape="circle"
      className={styles.jump ?? ''}
      data-scroll-latest="true"
      aria-label="滚动到最新"
      icon={<ChevronDown size={16} />}
      onClick={() => {
        pinToBottom(pane);
        pinnedRef.current = true;
        setPinned(true);
      }}
    />
  );
}
