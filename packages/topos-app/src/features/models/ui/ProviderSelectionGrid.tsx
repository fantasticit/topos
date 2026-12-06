import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Check, Link } from 'lucide-react';
import { ProviderLogo } from './ProviderLogo.js';
import styles from './provider-selection-grid.module.css';

export interface ProviderChoice {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  /** 归入「本机程序」组的本机客户端。本机地址上的 API 服务仍属「API 服务」。 */
  readonly local: boolean;
  /** 本机程序已就绪：副标题前加 ✓ 字形，不只靠颜色区分。 */
  readonly ready?: boolean;
  readonly icon?: ReactNode;
}

export const CUSTOM_PROVIDER_CHOICE: ProviderChoice = {
  id: 'custom',
  name: '其他兼容服务',
  subtitle: '连接 OpenAI 兼容接口',
  local: false,
  icon: <Link size={24} aria-hidden="true" />,
};

/** 本机 API 服务与本机客户端共用分组，不改变连接协议。 */
export function isLocalProvider(baseUrl: string, local?: boolean): boolean {
  if (local) {
    return true;
  }
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

function adjacentIndex(event: KeyboardEvent, buttons: HTMLButtonElement[], index: number) {
  if (event.key === 'Home') {
    return 0;
  }
  if (event.key === 'End') {
    return buttons.length - 1;
  }
  if (event.key === 'ArrowRight') {
    return Math.min(buttons.length - 1, index + 1);
  }
  if (event.key === 'ArrowLeft') {
    return Math.max(0, index - 1);
  }
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
    return undefined;
  }
  const current = buttons[index]!.getBoundingClientRect();
  const down = event.key === 'ArrowDown';
  const candidates = buttons
    .map((button, target) => ({ target, rect: button.getBoundingClientRect() }))
    .filter(({ rect }) => (down ? rect.top > current.top : rect.top < current.top))
    .sort(
      (a, b) =>
        Math.abs(a.rect.top - current.top) - Math.abs(b.rect.top - current.top) ||
        Math.abs(a.rect.left - current.left) - Math.abs(b.rect.left - current.left),
    );
  return candidates[0]?.target ?? index;
}

export function ProviderSelectionGrid(props: {
  choices: readonly ProviderChoice[];
  selectedId?: string | undefined;
  onSelect(id: string): void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent<HTMLButtonElement>, id: string) => {
    const buttons = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const index = buttons.findIndex((one) => one.dataset.modelProvider === id);
    const target = adjacentIndex(event, buttons, index);
    if (target === undefined) {
      return;
    }
    event.preventDefault();
    buttons[target]?.focus();
    if (target !== index) {
      buttons[target]?.click();
    }
  };
  return (
    <div ref={root} className={styles.groups} role="group" aria-label="选择供应商">
      {[
        { local: true, title: '本机程序' },
        { local: false, title: 'API 服务' },
      ].map((group) => {
        const choices = props.choices.filter((one) => one.local === group.local);
        return choices.length === 0 ? null : (
          <section key={group.title} className={styles.group} aria-label={group.title}>
            <h3 className={styles.title}>{group.title}</h3>
            <div className={styles.grid}>
              {choices.map((one) => (
                <button
                  type="button"
                  key={one.id}
                  className={styles.card}
                  aria-label={one.name}
                  aria-description={one.subtitle}
                  title={one.name}
                  aria-pressed={props.selectedId === one.id}
                  data-model-provider={one.id}
                  onClick={() => props.onSelect(one.id)}
                  onKeyDown={(event) => move(event, one.id)}
                >
                  {one.icon ?? (
                    <ProviderLogo
                      id={one.id}
                      name={one.name}
                      size={24}
                      fallback={one.local ? 'terminal' : 'initial'}
                    />
                  )}
                  <span className={styles.copy}>
                    <strong>{one.name}</strong>
                    <small
                      title={one.subtitle}
                      className={one.ready ? styles.ready : undefined}
                      data-provider-ready={one.ready ? 'true' : undefined}
                    >
                      {one.ready ? <Check size={12} aria-hidden="true" /> : null}
                      {one.subtitle}
                    </small>
                  </span>
                  <span className={styles.check}>
                    {props.selectedId === one.id ? <Check size={16} aria-hidden="true" /> : null}
                  </span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
