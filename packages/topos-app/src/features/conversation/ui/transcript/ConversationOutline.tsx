import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from 'antd';
import type { TranscriptBlock } from '@/features/conversation/model/transcript/transcript-types.js';
import { mentionPlainText } from '@/shared/lib/mention.js';
import styles from './conversation-outline.module.css';

function summaryOf(block: TranscriptBlock): string {
  const text =
    block.kind === 'user'
      ? (block.row.text ?? block.row.preview ?? '')
      : (block.rows.find((row) => (row.text ?? '').trim() !== '')?.text ??
        block.rows.find((row) => (row.preview ?? '').trim() !== '')?.preview ??
        '');
  return mentionPlainText(text).replace(/\s+/g, ' ').trim().slice(0, 120);
}

function targetOf(block: TranscriptBlock): string | undefined {
  return block.kind === 'user' ? block.row.id : block.rows[0]?.id;
}

function nearestPointerAnchor(
  track: HTMLElement,
  clientY: number,
): { index: number; node: HTMLElement } | undefined {
  const anchors = track.querySelectorAll<HTMLElement>('[data-outline-anchor]');
  const first = anchors.item(0);
  const second = anchors.item(1);
  if (first === null) {
    return undefined;
  }
  const pitch = second === null ? first.offsetHeight : second.offsetTop - first.offsetTop;
  const firstCenter = first.offsetTop + first.offsetHeight / 2;
  const pointerOffset = clientY - track.getBoundingClientRect().top + track.scrollTop;
  const index = Math.max(
    0,
    Math.min(anchors.length - 1, Math.round((pointerOffset - firstCenter) / pitch)),
  );
  const node = anchors.item(index);
  if (node === null) {
    return undefined;
  }
  const frame = node.getBoundingClientRect();
  return Math.abs(clientY - (frame.top + frame.height / 2)) <= 16 ? { index, node } : undefined;
}

export function ConversationOutline(props: {
  activeId?: string | undefined;
  blocks: readonly TranscriptBlock[];
  onNavigate?: (id: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState({ text: '', left: 0, top: 0 });
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const activeId = props.activeId ?? selected;
  const interactionIndex = hoveredIndex ?? focusedIndex;
  const tooltipVisible = interactionIndex !== null;
  const navigateTo = (id: string) => {
    if (props.onNavigate !== undefined) {
      props.onNavigate(id);
      setSelected(id);
      return;
    }
    const anchors = document.querySelectorAll('[data-outline-target]');
    for (const anchor of anchors) {
      if (anchor.getAttribute('data-outline-target') === id) {
        anchor.scrollIntoView({ block: 'center' });
        setSelected(id);
        break;
      }
    }
  };
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (track === null || activeId === null) {
      return;
    }
    const anchor = [...track.querySelectorAll<HTMLElement>('[data-outline-anchor]')].find(
      (node) => node.dataset.outlineAnchor === activeId,
    );
    if (anchor === undefined) {
      return;
    }
    const top = anchor.offsetTop;
    const bottom = top + anchor.offsetHeight;
    if (top < track.scrollTop) {
      track.scrollTop = top;
    } else if (bottom > track.scrollTop + track.clientHeight) {
      track.scrollTop = bottom - track.clientHeight;
    }
  }, [activeId]);
  if (props.blocks.length === 0) {
    return null;
  }
  return (
    <nav
      className={styles.outline}
      aria-label="对话目录"
      data-conversation-outline="true"
      data-outline-interacting={interactionIndex === null ? undefined : 'true'}
    >
      <div
        className={styles.track}
        ref={trackRef}
        onMouseLeave={() => {
          setHoveredIndex(null);
        }}
        onMouseMove={(event) => {
          const nearest = nearestPointerAnchor(event.currentTarget, event.clientY);
          if (nearest === undefined) {
            setHoveredIndex(null);
            return;
          }
          if (nearest.index === hoveredIndex) {
            return;
          }
          const frame = nearest.node.getBoundingClientRect();
          setHoveredIndex(nearest.index);
          setTooltip({
            text: nearest.node.getAttribute('aria-label') ?? '',
            left: Math.max(8, Math.min(window.innerWidth - 268, frame.right + 12)),
            top: frame.top - 10,
          });
        }}
        onClick={(event) => {
          if (event.target !== event.currentTarget) {
            return;
          }
          const nearest = nearestPointerAnchor(event.currentTarget, event.clientY);
          const id = nearest?.node.dataset.outlineAnchor;
          if (id !== undefined) {
            navigateTo(id);
          }
        }}
      >
        {props.blocks.map((block, index) => {
          const id = targetOf(block);
          if (id === undefined) {
            return null;
          }
          const kind = block.kind;
          const summary = summaryOf(block);
          const description = `${kind === 'user' ? '用户消息' : '助手回复'}：${summary || '无文字摘要'}`;
          return (
            <Button
              key={id}
              type="text"
              className={styles.anchor ?? ''}
              data-outline-kind={kind}
              data-outline-anchor={id}
              data-outline-proximity={
                interactionIndex === null
                  ? undefined
                  : Math.min(Math.abs(index - interactionIndex), 3)
              }
              aria-label={description}
              aria-current={activeId === id ? 'location' : undefined}
              onMouseEnter={(event) => {
                setHoveredIndex(index);
                const frame = event.currentTarget.getBoundingClientRect();
                setTooltip({
                  text: description,
                  left: Math.max(8, Math.min(window.innerWidth - 268, frame.right + 12)),
                  top: frame.top - 10,
                });
              }}
              onFocus={(event) => {
                setFocusedIndex(index);
                const frame = event.currentTarget.getBoundingClientRect();
                setTooltip({
                  text: description,
                  left: Math.max(8, Math.min(window.innerWidth - 268, frame.right + 12)),
                  top: frame.top - 10,
                });
              }}
              onBlur={() => {
                setFocusedIndex(null);
              }}
              onClick={() => {
                navigateTo(id);
              }}
            >
              <span className={styles.mark} aria-hidden="true" />
            </Button>
          );
        })}
      </div>
      {createPortal(
        <span
          className={styles.tooltip}
          role="tooltip"
          aria-hidden={!tooltipVisible}
          data-conversation-outline-tooltip="true"
          data-visible={tooltipVisible ? 'true' : undefined}
          style={{ left: tooltip.left, top: tooltip.top }}
        >
          {tooltip.text}
        </span>,
        document.body,
      )}
    </nav>
  );
}
