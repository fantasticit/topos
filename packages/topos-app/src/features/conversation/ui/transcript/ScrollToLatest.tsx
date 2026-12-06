import { resumeContentFollow } from '@/features/conversation/ui/transcript/scroll-reading-anchor.js';
import { Button } from '@topos/ui/controls.js';
import { ChevronDown as CaretDown } from '@topos/ui/icons.js';
import { useLayoutEffect, useState } from 'react';

import {
  followPinned,
  pinToBottom,
  watchPinned,
} from '@/features/conversation/ui/transcript/scroll-pin.js';
import { isFollowing, setFollowing } from '@/features/conversation/ui/transcript/scroll-follow.js';
import styles from '@/features/conversation/ui/transcript/scroll-to-latest.module.css';
import { motionReduced } from '@/shared/lib/reduced-motion.js';

const NO_UNREAD: readonly string[] = [];

/**
 * 点「回到底部」：平滑滚到底并恢复跟随；减少动态效果时直接定位。
 *
 * 跟随状态先恢复再滚：平滑滚动途中内容又长高时，`followPinned` 接着把它钉到新的底部。
 */
function returnToLatest(pane: HTMLElement): void {
  if (motionReduced()) {
    pinToBottom(pane);
    return;
  }
  resumeContentFollow(pane);
  setFollowing(pane, true);
  pane.scrollTo({ top: Math.max(0, pane.scrollHeight - pane.clientHeight), behavior: 'smooth' });
}

export function ScrollToLatest(props: {
  readonly pane: HTMLElement | null;
  /** 内容长高了。**跟随中才跟**——人往上翻着看历史时不打断他（判据见 `scroll-follow.ts`）。 */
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
  /**
   * 正在长的那一轮回复的标识（`latestReplyKeyOf`）。离开底部期间内容每长一次，就把这一轮
   * 记作未读；同一轮只记一次（U05）。缺席即末行是用户消息，没有回复可计。
   */
  readonly replyKey?: string | undefined;
}) {
  const [pinned, setPinned] = useState(true);
  const [unread, setUnread] = useState<readonly string[]>(NO_UNREAD);
  const pane = props.pane;
  useLayoutEffect(() => {
    if (pane === null) {
      setPinned(true);
      return undefined;
    }
    return watchPinned(pane, (next) => {
      setPinned(next);
      // 回到底部即读完：未读清零，再离底时从零计起。
      if (next) {
        setUnread(NO_UNREAD);
      }
    });
  }, [pane]);
  const replyKey = props.replyKey;
  useLayoutEffect(() => {
    if (pane === null) {
      return;
    }
    resumeContentFollow(pane);
    followPinned(pane);
    // 跟随中长出来的内容用户已经看着了，不算未读。
    if (replyKey !== undefined && !isFollowing(pane)) {
      setUnread((list) => (list.includes(replyKey) ? list : [...list, replyKey]));
    }
  }, [props.stickKey, replyKey, pane]);
  useLayoutEffect(() => {
    if (pane === null || props.jumpKey === undefined) {
      return;
    }
    pinToBottom(pane);
  }, [props.jumpKey, pane]);
  if (pane === null || pinned) {
    return null;
  }
  const count = unread.length;
  return (
    <Button
      type="default"
      shape={count === 0 ? 'circle' : 'round'}
      className={styles.jump ?? ''}
      data-scroll-latest="true"
      data-unread={count === 0 ? undefined : String(count)}
      // 有未读时按钮的名字就是那句「{n} 条新回复」；条数变化礼貌播报一次。
      aria-label={count === 0 ? '滚动到最新' : undefined}
      aria-live="polite"
      icon={<CaretDown size={16} />}
      onClick={() => returnToLatest(pane)}
    >
      {count === 0 ? null : `${String(count)} 条新回复`}
    </Button>
  );
}
