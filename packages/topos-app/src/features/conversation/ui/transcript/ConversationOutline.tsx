import { List } from 'lucide-react';
import { useConversationHeader } from '../conversation-header-context.js';
import { useHistoryReveal } from '../tasks/use-history-reveal.js';
import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@topos/ui/controls.js';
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

function descriptionOf(block: TranscriptBlock): string {
  const kind = block.kind === 'user' ? '用户消息' : '助手回复';
  return `${kind}：${summaryOf(block) || '无文字摘要'}`;
}

function CompactOutline(props: {
  readonly blocks: readonly TranscriptBlock[];
  readonly activeId: string | null;
  readonly onNavigate: (id: string) => void;
  readonly inHeader?: boolean;
  readonly inMenu?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const id = useId();
  const close = () => {
    restoreFocus.current = true;
    setOpen(false);
  };
  useLayoutEffect(() => {
    if (open) {
      const current =
        panel.current?.querySelector<HTMLElement>('[aria-current]') ??
        panel.current?.querySelector<HTMLElement>('button');
      current?.focus();
    } else if (restoreFocus.current) {
      // WebKit 移除当前聚焦的目录项时会重置焦点，提交关闭后再归还。
      restoreFocus.current = false;
      trigger.current?.focus();
    }
  }, [open]);
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const dismissOutside = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
    };
  }, [open]);
  return (
    <div
      ref={root}
      className={props.inHeader ? styles.header : styles.compact}
      onKeyDown={(event) => {
        if (!open || event.key !== 'Escape') {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <Button
        ref={trigger}
        type="text"
        aria-label="对话目录"
        icon={<List size={18} />}
        data-compact-outline-trigger
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {props.inMenu ? '对话目录' : null}
      </Button>
      {open ? (
        <div id={id} ref={panel} className={styles.compactList} role="group" aria-label="消息定位">
          {props.blocks.filter((block) => block.kind === 'user').length === 0 ? (
            <p>对话还没有内容</p>
          ) : null}
          {props.blocks
            .filter((block) => block.kind === 'user')
            .map((block) => {
              const target = targetOf(block);
              if (target === undefined) {
                return null;
              }
              return (
                <Button
                  key={target}
                  type="text"
                  className={styles.compactItem ?? ''}
                  data-compact-outline-item
                  aria-current={props.activeId === target ? 'location' : undefined}
                  onClick={() => {
                    props.onNavigate(target);
                    close();
                  }}
                >
                  <span className={styles.itemSummary}>{summaryOf(block) || '无文字摘要'}</span>
                  {block.kind === 'user' && block.row.at !== undefined ? (
                    <time dateTime={new Date(block.row.at).toISOString()}>
                      {new Date(block.row.at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  ) : null}
                </Button>
              );
            })}
        </div>
      ) : null}
    </div>
  );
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

export const ConversationOutline = memo(function ConversationOutline(props: {
  activeId?: string | undefined;
  blocks: readonly TranscriptBlock[];
  onNavigate?: (id: string) => void;
}) {
  const header = useConversationHeader();
  useHistoryReveal(props.onNavigate);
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
  const target = header.menuTarget;
  if (header.target && !target) {
    return null;
  }
  if (target) {
    return createPortal(
      <CompactOutline
        inHeader
        inMenu
        blocks={props.blocks}
        activeId={activeId}
        onNavigate={navigateTo}
      />,
      target,
    );
  }
  return (
    <>
      <CompactOutline blocks={props.blocks} activeId={activeId} onNavigate={navigateTo} />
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
            const description = descriptionOf(block);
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
    </>
  );
});
