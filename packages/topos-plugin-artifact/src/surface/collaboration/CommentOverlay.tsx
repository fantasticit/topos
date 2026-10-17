import { Button } from 'antd';

import type { CommentSelection } from './comment-selection.js';
import styles from './collaboration-workspace.module.css';

export function CommentOverlay(props: {
  readonly selection: CommentSelection | null;
  readonly hover: CommentSelection | null;
  readonly located: CommentSelection | null;
  readonly enabled: boolean;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly onCreate: () => void;
}) {
  const outline = props.selection ?? props.located ?? props.hover;
  return (
    <>
      {outline === null ? null : (
        <div
          aria-hidden="true"
          className={
            props.selection !== null || props.located !== null
              ? (styles.selectedOutline ?? '')
              : (styles.hoverOutline ?? '')
          }
          style={{
            left: outline.rect.x,
            top: outline.rect.y,
            width: outline.rect.width,
            height: outline.rect.height,
          }}
        />
      )}
      {props.selection === null || !props.enabled ? null : (
        <Button
          className={styles.commentAdd ?? ''}
          type="primary"
          shape="circle"
          aria-label="在选中位置添加评论"
          style={{
            left: Math.max(
              0,
              Math.min(
                props.selection.rect.x + props.selection.rect.width - 16,
                props.frameWidth - 40,
              ),
            ),
            top: Math.max(0, Math.min(props.selection.rect.y - 18, props.frameHeight - 40)),
          }}
          onClick={props.onCreate}
        >
          +
        </Button>
      )}
    </>
  );
}
