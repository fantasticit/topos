import { List } from 'lucide-react';
import { useConversationHeader } from '../conversation-header-context.js';
import { useHistoryReveal } from '../tasks/use-history-reveal.js';
import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@topos/ui/controls.js';
import type { TranscriptBlock } from '@/features/conversation/model/transcript/transcript-types.js';
import { mentionPlainText } from '@/shared/lib/mention.js';
import styles from './conversation-outline.module.css';

/**
 * 对话目录（U03）。**每轮一格**：一轮从用户的一句话开始，跳转落在那句话上。
 *
 * 两种形态读同一份轮次表：宽窗在正文右沿画一列刻度，悬停 / 聚焦弹出目录；窄窗正文两侧
 * 没有余地，改由顶栏一颗「对话目录」按钮打开同一份列表。只有 1 轮时两种都不出现——
 * 一格的目录不帮任何忙。
 */
interface OutlineTurn {
  readonly id: string;
  readonly summary: string;
}

/** 宽窗判据：正文轴外留得出一列刻度与弹出目录。与样式表原先的容器断点同值。 */
const WIDE_MIN_WIDTH = 1040;
const EMPTY_SUMMARY = '无文字摘要';

function summaryOf(text: string): string {
  return mentionPlainText(text).replace(/\s+/g, ' ').trim().slice(0, 120);
}

function turnsOf(blocks: readonly TranscriptBlock[]): readonly OutlineTurn[] {
  return blocks.flatMap((block) =>
    block.kind === 'user'
      ? [{ id: block.row.id, summary: summaryOf(block.row.text ?? block.row.preview ?? '') }]
      : [],
  );
}

/** 当前位置所在的那一轮：活动块（用户句或回复）往前最近的一句用户消息。 */
function currentTurnOf(
  blocks: readonly TranscriptBlock[],
  activeId: string | undefined,
): string | undefined {
  let owner: string | undefined;
  for (const block of blocks) {
    if (block.kind === 'user') {
      owner = block.row.id;
    }
    const ids = block.kind === 'user' ? [block.row.id] : block.rows.map((row) => row.id);
    if (activeId !== undefined && ids.includes(activeId)) {
      return owner;
    }
  }
  return owner;
}

function useWide(container: HTMLElement | null): boolean {
  const [wide, setWide] = useState(() => (container?.clientWidth ?? 0) > WIDE_MIN_WIDTH);
  useLayoutEffect(() => {
    if (container === null) {
      setWide(false);
      return undefined;
    }
    const update = () => setWide(container.clientWidth > WIDE_MIN_WIDTH);
    update();
    const Observer = globalThis.ResizeObserver;
    if (typeof Observer !== 'function') {
      return undefined;
    }
    const observer = new Observer(update);
    observer.observe(container);
    return () => observer.disconnect();
  }, [container]);
  return wide;
}

const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };

/** `↑` `↓` 在一组按钮间移动焦点；返回是否处理了这一键。 */
function moveFocus(event: KeyboardEvent<HTMLElement>, selector: string): boolean {
  const step = ARROW_STEPS[event.key] ?? 0;
  const group = event.currentTarget.closest('[data-outline-group]');
  if (step === 0 || group === null) {
    return false;
  }
  event.preventDefault();
  const nodes = [...group.querySelectorAll<HTMLElement>(selector)];
  const index = nodes.indexOf(event.currentTarget);
  nodes[Math.max(0, Math.min(nodes.length - 1, index + step))]?.focus();
  return true;
}

function turnLabel(index: number, turn: OutlineTurn): string {
  return `${String(index + 1)} · ${turn.summary || EMPTY_SUMMARY}`;
}

function OutlinePanel(props: {
  readonly turns: readonly OutlineTurn[];
  readonly current: string | undefined;
  readonly highlighted: string | undefined;
  readonly onNavigate: (id: string) => void;
}) {
  return (
    <div className={styles.panel} data-outline-panel="true">
      <p className={styles.panelTitle}>对话目录</p>
      {props.turns.map((turn, index) => (
        <Button
          key={turn.id}
          type="text"
          tabIndex={-1}
          className={styles.item ?? ''}
          data-outline-item={turn.id}
          data-empty={turn.summary === '' ? 'true' : undefined}
          data-highlighted={props.highlighted === turn.id ? 'true' : undefined}
          aria-current={props.current === turn.id ? 'location' : undefined}
          onClick={() => props.onNavigate(turn.id)}
        >
          <span className={styles.itemSummary}>{turnLabel(index, turn)}</span>
        </Button>
      ))}
    </div>
  );
}

/** 宽窗：右沿一列刻度，悬停或聚焦弹出目录。只有当前那一格在 Tab 序列里。 */
function OutlineRail(props: {
  readonly turns: readonly OutlineTurn[];
  readonly current: string | undefined;
  readonly onNavigate: (id: string) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState<string | undefined>(undefined);
  const [dismissed, setDismissed] = useState(false);
  const open = (hovered || focused !== undefined) && !dismissed;
  const tabStop = props.current ?? props.turns.at(-1)?.id;
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (moveFocus(event, '[data-outline-tick]')) {
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setDismissed(true);
    }
  };
  return (
    <nav
      className={styles.rail}
      aria-label="对话目录"
      data-outline-group="true"
      data-conversation-outline="true"
      onMouseEnter={() => {
        setHovered(true);
        setDismissed(false);
      }}
      onMouseLeave={() => setHovered(false)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocused(undefined);
          setDismissed(false);
        }
      }}
    >
      {open ? (
        <OutlinePanel
          turns={props.turns}
          current={props.current}
          highlighted={focused}
          onNavigate={props.onNavigate}
        />
      ) : null}
      <div className={styles.ticks}>
        {props.turns.map((turn, index) => (
          <Button
            key={turn.id}
            type="text"
            className={styles.tick ?? ''}
            data-outline-tick={turn.id}
            tabIndex={turn.id === tabStop ? 0 : -1}
            aria-label={`跳到第 ${String(index + 1)} 轮：${turn.summary || EMPTY_SUMMARY}`}
            aria-current={props.current === turn.id ? 'location' : undefined}
            onFocus={() => {
              setFocused(turn.id);
              setDismissed(false);
            }}
            onKeyDown={onKeyDown}
            onClick={() => props.onNavigate(turn.id)}
          >
            <span className={styles.mark} aria-hidden="true" />
          </Button>
        ))}
      </div>
    </nav>
  );
}

function useDismissOutside(open: boolean, root: HTMLElement | null, close: () => void) {
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !root?.contains(event.target)) {
        close();
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [close, open, root]);
}

/** 窄窗：顶栏一颗按钮打开同一份列表。`Esc` 关闭并把焦点还给按钮；跳转后焦点交给该轮。 */
function OutlineMenu(props: {
  readonly turns: readonly OutlineTurn[];
  readonly current: string | undefined;
  readonly onNavigate: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const id = useId();
  const closeRef = useRef(() => setOpen(false));
  useDismissOutside(open, root, closeRef.current);
  useLayoutEffect(() => {
    if (open) {
      const current =
        list.current?.querySelector<HTMLElement>('[aria-current]') ??
        list.current?.querySelector<HTMLElement>('button');
      current?.focus();
    } else if (restoreFocus.current) {
      // WebKit 移除当前聚焦的目录项时会重置焦点，提交关闭后再归还。
      restoreFocus.current = false;
      trigger.current?.focus();
    }
  }, [open]);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (moveFocus(event, '[data-outline-item]')) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      restoreFocus.current = true;
      setOpen(false);
    }
  };
  return (
    <div ref={setRoot} className={styles.menu}>
      <Button
        ref={trigger}
        type="text"
        aria-label="对话目录"
        icon={<List size={16} aria-hidden="true" />}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        对话目录
      </Button>
      {open ? (
        <div
          id={id}
          ref={list}
          className={styles.list}
          data-outline-list="true"
          data-outline-group="true"
          role="group"
          aria-label="对话目录"
        >
          {props.turns.map((turn, index) => (
            <Button
              key={turn.id}
              type="text"
              className={styles.item ?? ''}
              data-outline-item={turn.id}
              data-empty={turn.summary === '' ? 'true' : undefined}
              aria-current={props.current === turn.id ? 'location' : undefined}
              onKeyDown={onKeyDown}
              onClick={() => {
                setOpen(false);
                props.onNavigate(turn.id);
              }}
            >
              <span className={styles.itemSummary}>{turnLabel(index, turn)}</span>
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export const ConversationOutline = memo(function ConversationOutline(props: {
  readonly blocks: readonly TranscriptBlock[];
  /** 视口里当前那一块的键（虚拟器的 `activeKey`）。 */
  readonly activeId?: string | undefined;
  /** 正文滚动区：按它的宽度决定画刻度还是顶栏按钮。 */
  readonly container: HTMLElement | null;
  /** 跳到某一轮（参数是该轮用户消息的行标识）。 */
  readonly onNavigate: (id: string) => void;
}) {
  const header = useConversationHeader();
  useHistoryReveal(props.onNavigate);
  const wide = useWide(props.container);
  const turns = turnsOf(props.blocks);
  if (turns.length < 2) {
    return null;
  }
  const current = currentTurnOf(props.blocks, props.activeId);
  if (wide) {
    return <OutlineRail turns={turns} current={current} onNavigate={props.onNavigate} />;
  }
  const menu = <OutlineMenu turns={turns} current={current} onNavigate={props.onNavigate} />;
  return header.target === null ? menu : createPortal(menu, header.target);
});
