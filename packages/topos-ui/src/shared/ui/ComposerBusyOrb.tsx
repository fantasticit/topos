import { useLayoutEffect, useRef, useState } from 'react';
import { ThinkingOrb, type OrbTheme } from 'thinking-orbs';

import styles from './composer-send-button.module.css';

export type ComposerActivity = 'queued' | 'thinking' | 'writing' | 'working' | 'waiting';

/** 忙碌视觉固定使用 Solving，语义阶段只控制等待暂停。 */
export function ComposerBusyOrb({
  activity = 'working',
}: {
  readonly activity?: ComposerActivity | undefined;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const [surface, setSurface] = useState({
    theme: 'dark' as OrbTheme,
    ink: '',
    paused: false,
  });
  useLayoutEffect(() => {
    const root = document.documentElement;
    const update = () => {
      if (host.current === null) {
        return;
      }
      const ink = getComputedStyle(host.current).color;
      const channels =
        ink
          .match(/[\d.]+/g)
          ?.slice(0, 3)
          .map(Number) ?? [];
      // 透明按钮沿用主题前景墨色，这里选择对应的粒子深度校准。
      const lightInk = channels.reduce((sum, channel) => sum + channel, 0) > 384;
      setSurface({
        theme: lightInk ? 'dark' : 'light',
        ink,
        paused: root.dataset.motion === 'reduce',
      });
    };
    const observer = new MutationObserver(update);
    observer.observe(root, {
      attributes: true,
      attributeFilter: [
        'data-theme',
        'data-scheme',
        'data-theme-committed',
        'data-motion',
        'style',
      ],
    });
    update();
    return () => observer.disconnect();
  }, []);
  return (
    <span ref={host} className={styles.orb} aria-hidden="true">
      <ThinkingOrb
        state="solving"
        size={64}
        style={{ width: 32, height: 32 }}
        theme={surface.theme}
        color={surface.ink}
        paused={surface.paused || activity === 'waiting'}
        aria-hidden="true"
        data-composer-orb="solving"
        data-composer-activity={activity}
      />
    </span>
  );
}
