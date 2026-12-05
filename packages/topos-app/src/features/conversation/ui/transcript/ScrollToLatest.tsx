import { resumeContentFollow } from '@/features/conversation/ui/transcript/scroll-reading-anchor.js';
import { Button } from '@topos/ui/controls.js';
import { ChevronDown as CaretDown } from '@topos/ui/icons.js';
import { useLayoutEffect, useRef, useState } from 'react';

import {
  followPinned,
  pinToBottom,
  watchPinned,
} from '@/features/conversation/ui/transcript/scroll-pin.js';
import styles from '@/features/conversation/ui/transcript/scroll-to-latest.module.css';

export function ScrollToLatest(props: {
  readonly pane: HTMLElement | null;
  /** 内容长高了。**贴底才跟**——人往上翻着看历史时不打断他。 */
  readonly stickKey?: number | string;
  /**
   * **用户自己刚说了一句话。** 这个键一变就无条件回到底部，不看他此刻翻到了哪里。
   *
   * 与 `stickKey` 的分工是"谁在动"：模型那一侧源源不断地长内容，抢滚动条是打扰；
   * 而用户刚把一句话发出去，他要看的就是这句话之后发生了什么——那时留在半空中的
   * 历史里，反而会让人以为发送没成功。
   *
   * 取的是**最后一条用户消息的标识**而不是"发送了几次"：发送到消息落进转录之间还隔着
   * 一次往返，按次数滚会滚到一个还没有那句话的底部。
   */
  readonly jumpKey?: string | undefined;
}) {
  const [pinned, setPinned] = useState(true);
  const pinnedRef = useRef(true);
  const pane = props.pane;
  useLayoutEffect(() => {
    if (pane === null) {
      pinnedRef.current = true;
      setPinned(true);
      return undefined;
    }
    return watchPinned(
      pane,
      (next) => {
        pinnedRef.current = next;
        setPinned(next);
      },
      () => pinnedRef.current,
    );
  }, [pane]);
  useLayoutEffect(() => {
    if (pane === null) {
      return;
    }
    resumeContentFollow(pane);
    const next = followPinned(pane, pinnedRef.current);
    pinnedRef.current = next;
    setPinned(next);
  }, [props.stickKey, pane]);
  useLayoutEffect(() => {
    if (pane === null || props.jumpKey === undefined) {
      return;
    }
    pinToBottom(pane);
    pinnedRef.current = true;
    setPinned(true);
  }, [props.jumpKey, pane]);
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
      icon={<CaretDown size={16} />}
      onClick={() => {
        pinToBottom(pane);
        pinnedRef.current = true;
        setPinned(true);
      }}
    />
  );
}
