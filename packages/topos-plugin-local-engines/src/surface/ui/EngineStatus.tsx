/**
 * 一行引擎的状态区：图形 + 状态词、说明、原因行、安装说明链接；可用时只有副行。图形三种且总与
 * 状态词同时出现（不只靠颜色），进行中在减少动态效果下换成静态沙漏（换形是状态，旋转是运动）。
 */
import { Circle, CircleNotch, HourglassMedium, Warning } from '@phosphor-icons/react';
import { Button } from '@topos/ui/controls.js';

import {
  ENGINE_VIEWS,
  GUIDE_LINK,
  readyLineOf,
  type EngineDisplay,
  type EngineTone,
} from '../model/engine-view.js';
import styles from './engine-settings.module.css';

function Glyph(props: { readonly tone: EngineTone }) {
  if (props.tone === 'progress') {
    return (
      <>
        <CircleNotch size={14} className={styles.spin} aria-hidden="true" />
        <HourglassMedium size={14} className={styles.still} aria-hidden="true" />
      </>
    );
  }
  return props.tone === 'error' ? (
    <Warning size={14} aria-hidden="true" />
  ) : (
    <Circle size={14} aria-hidden="true" />
  );
}

// 各项都是必传键、值可以为空：调用方漏传会编译报错，而不是悄悄少显示一块。
export function EngineStatus(props: {
  readonly display: EngineDisplay | undefined;
  readonly message: string | undefined;
  readonly version: string | undefined;
  readonly reason: { readonly source: string; readonly text: string } | undefined;
  readonly guideUrl: string | undefined;
  readonly onGuide: ((url: string) => void) | undefined;
}) {
  const { display } = props;
  if (display === undefined) {
    return null;
  }
  const view = ENGINE_VIEWS[display];
  const guide = view.guide === true && props.guideUrl !== undefined ? props.guideUrl : undefined;
  return (
    <div
      className={styles.status}
      role="status"
      aria-live="polite"
      data-local-engine-display={display}
      key={display}
    >
      {view.tone === undefined ? (
        <div className={styles.meta}>{readyLineOf(props.version)}</div>
      ) : (
        <div className={styles.meta}>
          <span className={styles.state} data-tone={view.tone}>
            <span className={styles.glyph}>
              <Glyph tone={view.tone} />
            </span>
            {view.word}
          </span>
        </div>
      )}
      {props.message === undefined ? null : <div className={styles.message}>{props.message}</div>}
      {props.reason === undefined ? null : (
        <div className={styles.reason} data-local-engine-reason="true">
          <span className={styles.source}>{props.reason.source}</span>
          <span className={styles.original}>{props.reason.text}</span>
        </div>
      )}
      {guide === undefined || props.onGuide === undefined ? null : (
        <Button
          type="link"
          className={styles.guide ?? ''}
          data-local-engine-guide="true"
          onClick={() => props.onGuide?.(guide)}
        >
          {GUIDE_LINK}
        </Button>
      )}
    </div>
  );
}
