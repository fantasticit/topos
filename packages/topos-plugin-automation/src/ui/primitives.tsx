import { Button, Input } from 'antd';
import { Check, ChevronDown, Pencil } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { SummonRef } from '@topos/core/protocol';

import type { LaunchpadAsset, ListedModel, SummonCard } from './contracts.js';
import menuStyles from './composer-menu.module.css';

export function cx(...parts: ReadonlyArray<string | false | undefined>): string {
  return parts.filter((part): part is string => typeof part === 'string' && part !== '').join(' ');
}

export function useDismiss(open: boolean, onDismiss: () => void): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) {
      return;
    }
    const close = (event: PointerEvent): void => {
      if (event.target instanceof Node && ref.current?.contains(event.target) !== true) {
        onDismiss();
      }
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [open, onDismiss]);
  return ref;
}

export { MentionTextArea } from './TextEditor.js';

export function ComposerModel(props: {
  models: readonly ListedModel[];
  currentModelId: string | null;
  placement?: 'up-end' | 'up-start' | 'down-start' | undefined;
  maxHeight?: number | undefined;
  onSelect: (profileId: string) => void;
  onConfigure: () => void;
}) {
  const placement = props.placement ?? 'up-end';
  const [open, setOpen] = useState(false);
  const root = useDismiss(open, () => setOpen(false));
  const current = props.models.find((model) => model.id === props.currentModelId);
  return (
    <div className={menuStyles.wrap} ref={root}>
      <Button
        type="text"
        className={menuStyles.pill ?? ''}
        data-composer-model="true"
        data-model-id={current?.id ?? ''}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className={menuStyles.label}>{current?.displayName ?? ''}</span>
        <ChevronDown size={14} />
      </Button>
      {open ? (
        <div
          className={cx(
            menuStyles.panel,
            placement === 'up-end' && menuStyles.fromEnd,
            placement === 'down-start' && menuStyles.fromBelow,
          )}
          data-model-menu="true"
          {...(props.maxHeight === undefined ? {} : { style: { maxHeight: props.maxHeight } })}
        >
          <div className={menuStyles.list}>
            {props.models.map((model) => {
              const selected = model.id === props.currentModelId;
              return (
                <Button
                  key={model.id}
                  type="text"
                  block
                  className={cx(menuStyles.row, selected && menuStyles.rowActive)}
                  data-model-option={model.id}
                  data-model-current={String(selected)}
                  onClick={() => {
                    props.onSelect(model.id);
                    setOpen(false);
                  }}
                >
                  <span className={menuStyles.name}>{model.displayName}</span>
                  {selected ? <Check size={14} className={menuStyles.trail ?? ''} /> : null}
                </Button>
              );
            })}
          </div>
          <div className={menuStyles.actions}>
            <Button
              type="text"
              block
              className={menuStyles.row ?? ''}
              data-model-configure="true"
              onClick={() => {
                setOpen(false);
                props.onConfigure();
              }}
            >
              <Pencil size={14} />
              <span>配置自定义模型</span>
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function SkillPicker(props: {
  skills: readonly LaunchpadAsset[];
  query: string;
  lifted?: boolean | undefined;
  onQuery: (query: string) => void;
  onPick: (id: string) => void;
  onManage: () => void;
}) {
  const visible = props.skills.filter((skill) => skill.id.includes(props.query.trim()));
  return (
    <div data-skill-menu="true">
      <Input
        data-skill-search="true"
        value={props.query}
        onChange={(event) => props.onQuery(event.currentTarget.value)}
      />
      {visible.map((skill) => (
        <Button
          key={skill.id}
          type="text"
          data-asset-id={skill.id}
          data-asset-kind={skill.kind}
          onClick={() => props.onPick(skill.id)}
        >
          {skill.displayName ?? skill.id}
        </Button>
      ))}
      <Button type="text" data-skill-manage="true" onClick={props.onManage}>
        管理技能
      </Button>
    </div>
  );
}

export function SummonPicker(props: {
  cards: readonly SummonCard[];
  summoned: SummonRef | null;
  query: string;
  onQuery: (query: string) => void;
  onPick: (ref: SummonRef) => void;
  onClear?: (() => void) | undefined;
}) {
  const visible = props.cards.filter((card) => card.id.includes(props.query.trim()));
  return (
    <div data-summon-menu="true">
      <Input
        data-summon-search="true"
        value={props.query}
        onChange={(event) => props.onQuery(event.currentTarget.value)}
      />
      {visible.map((card) => (
        <Button
          key={`${card.kind}:${card.id}`}
          type="text"
          data-summon-id={card.id}
          onClick={() => props.onPick({ kind: card.kind, id: card.id })}
        >
          {card.displayName ?? card.id}
        </Button>
      ))}
      {props.onClear === undefined ? null : (
        <Button type="text" data-summon-clear="true" onClick={props.onClear}>
          清除
        </Button>
      )}
    </div>
  );
}

export interface MenuFloat {
  readonly side: 'below' | 'above';
  readonly left: number;
  readonly maxHeight: number;
}
export interface MenuFloatHandle {
  readonly ref: (node: HTMLElement | null) => void;
  readonly float: MenuFloat | null;
  readonly measure: () => void;
}
export function useMenuFloat(): MenuFloatHandle {
  const node = useRef<HTMLElement | null>(null);
  const [float, setFloat] = useState<MenuFloat | null>(null);
  const ref = useCallback((next: HTMLElement | null) => {
    node.current = next;
  }, []);
  const measure = useCallback(() => {
    if (node.current !== null) {
      setFloat(menuFloatOf(node.current));
    }
  }, []);
  return { ref, float, measure };
}

const CLIPPING = new Set(['auto', 'scroll', 'hidden', 'clip', 'overlay']);
function clipBoxOf(element: HTMLElement): { top: number; bottom: number } {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (CLIPPING.has(style.overflowX) || CLIPPING.has(style.overflowY)) {
      const rect = node.getBoundingClientRect();
      return { top: Math.max(rect.top, 0), bottom: Math.min(rect.bottom, window.innerHeight) };
    }
  }
  return { top: 0, bottom: window.innerHeight };
}

export function menuFloatOf(trigger: HTMLElement): MenuFloat {
  const rect = trigger.getBoundingClientRect();
  const box = clipBoxOf(trigger);
  const below = box.bottom - rect.bottom - 16;
  const above = rect.top - box.top - 16;
  const side = below >= above ? 'below' : 'above';
  return {
    side,
    left: trigger.offsetLeft,
    maxHeight: Math.max(160, Math.round(side === 'below' ? below : above)),
  };
}

export function serializeMention(value: { kind: string; id: string; label: string }): string {
  return `@${value.kind}{${value.id.replace(/[{}|]/g, '')}}`;
}

export function timeTextOf(at: number, today: number): string {
  const stamp = new Date(at);
  const clock = stamp.toLocaleTimeString('zh-CN', { hour12: false });
  return stamp.toDateString() === new Date(today).toDateString()
    ? clock
    : `${stamp.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })} ${clock}`;
}

export const SANDBOX_MODE_LABELS = {
  'read-only': '只读',
  'workspace-write': '工作区写入',
  'danger-full-access': '完全访问',
} as const;
