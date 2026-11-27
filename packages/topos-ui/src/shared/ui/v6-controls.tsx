import { useId, type ComponentProps, type ReactNode } from 'react';
import { Dropdown, Tooltip as AntTooltip } from 'antd';
import { MagnifyingGlass } from '@phosphor-icons/react';
import { Button, Slider } from '../../controls.js';
import styles from './v6-controls.module.css';

export { Switch, Checkbox, Input } from '../../controls.js';
export function Tooltip(props: ComponentProps<typeof AntTooltip>) {
  return <AntTooltip trigger={['hover', 'focus']} {...props} />;
}
export { OwnedPopconfirm } from './OwnedPopconfirm.js';

export interface ActionButtonProps extends ComponentProps<typeof Button> {
  readonly emphasis?: 'primary' | 'secondary' | 'tool' | 'icon';
}
export function ActionButton({ emphasis = 'secondary', className, ...props }: ActionButtonProps) {
  return (
    <Button
      {...props}
      type={
        ({ primary: 'primary', secondary: 'default', tool: 'text', icon: 'text' } as const)[
          emphasis
        ]
      }
      className={`${styles.action} ${className ?? ''}`}
      data-emphasis={emphasis}
    />
  );
}

export interface ChoiceItem {
  readonly id: string;
  readonly label: ReactNode;
  readonly count?: number;
  readonly disabled?: boolean;
}
export interface ChoiceStripProps {
  readonly label: string;
  readonly items: readonly ChoiceItem[];
  readonly value: string;
  readonly onChange: (id: string) => void;
  readonly kind?: 'segment' | 'tabs' | 'filter';
}
/** 三种层级共用键盘规则，保留各自独立形状。 */
export function ChoiceStrip({ kind = 'segment', ...props }: ChoiceStripProps) {
  const tabs = kind === 'tabs';
  return (
    <div
      className={styles.choices}
      data-kind={kind}
      role={tabs ? 'tablist' : 'group'}
      aria-label={props.label}
      onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
          return;
        }
        const enabled = props.items.filter((item) => !item.disabled);
        const current = enabled.findIndex((item) => item.id === props.value);
        const target = choiceIndex(event.key, current, enabled.length);
        const item = enabled[target];
        if (item === undefined) {
          return;
        }
        event.preventDefault();
        props.onChange(item.id);
        const buttons =
          event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
        buttons[target]?.focus();
      }}
    >
      {props.items.map((item) => (
        <button
          key={item.id}
          type="button"
          role={tabs ? 'tab' : undefined}
          aria-selected={tabs ? props.value === item.id : undefined}
          aria-pressed={tabs ? undefined : props.value === item.id}
          tabIndex={tabs && props.value !== item.id ? -1 : 0}
          disabled={item.disabled}
          data-selected={String(props.value === item.id)}
          onClick={() => props.onChange(item.id)}
        >
          {item.label}
          {item.count === undefined ? null : <span className={styles.count}>{item.count}</span>}
        </button>
      ))}
    </div>
  );
}
function choiceIndex(key: string, current: number, length: number): number {
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return length - 1;
  }
  return (current + (key === 'ArrowRight' ? 1 : -1) + length) % length;
}
export function SettingsGroup(props: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly children: ReactNode;
  readonly id?: string;
}) {
  return (
    <section className={styles.group} data-settings-section={props.id} tabIndex={-1}>
      <h2>{props.title}</h2>
      {props.description === undefined ? null : <p>{props.description}</p>}
      <div className={styles.rows}>{props.children}</div>
    </section>
  );
}
export function SettingsRow(props: {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly children: ReactNode;
  readonly htmlFor?: string;
}) {
  return (
    <div className={styles.row}>
      <div>
        <label htmlFor={props.htmlFor}>{props.title}</label>
        {props.description === undefined ? null : <p>{props.description}</p>}
      </div>
      <div className={styles.rowControl}>{props.children}</div>
    </div>
  );
}
export interface TextFieldProps extends Omit<ComponentProps<'input'>, 'size'> {
  readonly label: string;
  readonly error?: string;
}
export function TextField({ label, error, id, ...props }: TextFieldProps) {
  const generated = useId();
  const field = id ?? generated;
  return (
    <div className={styles.field}>
      <label htmlFor={field}>{label}</label>
      <input
        {...props}
        id={field}
        aria-invalid={error !== undefined}
        aria-describedby={error === undefined ? undefined : `${field}-error`}
      />
      {error === undefined ? null : (
        <small id={`${field}-error`} role="alert">
          {error}
        </small>
      )}
    </div>
  );
}
export function SearchField(
  props: Omit<ComponentProps<'input'>, 'type'> & { readonly label: string },
) {
  const { label, className, ...input } = props;
  return (
    <label className={`${styles.search} ${className ?? ''}`}>
      <MagnifyingGlass size={18} aria-hidden="true" />
      <input {...input} type="search" aria-label={label} />
    </label>
  );
}
export function TextAreaField(
  props: ComponentProps<'textarea'> & { readonly label: string; readonly error?: string },
) {
  const { label, error, id, ...input } = props;
  const generated = useId();
  const field = id ?? generated;
  return (
    <div className={styles.field}>
      <label htmlFor={field}>{label}</label>
      <textarea
        {...input}
        id={field}
        aria-invalid={error !== undefined}
        aria-describedby={error === undefined ? undefined : `${field}-error`}
      />
      {error === undefined ? null : (
        <small id={`${field}-error`} role="alert">
          {error}
        </small>
      )}
    </div>
  );
}
export function RangeField(props: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly onChange: (value: number) => void;
  readonly disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className={styles.range}>
      <label id={id}>{props.label}</label>
      <Slider
        aria-labelledby={id}
        ariaLabelledByForHandle={id}
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        disabled={props.disabled === true}
        range={false}
        value={props.value}
        onChange={props.onChange}
      />
      <output aria-live="polite">{props.value}</output>
    </div>
  );
}
export function SelectField(props: ComponentProps<'select'> & { readonly label: string }) {
  const { label, id, ...select } = props;
  const generated = useId();
  const field = id ?? generated;
  return (
    <div className={styles.field}>
      <label htmlFor={field}>{label}</label>
      <select {...select} id={field} />
    </div>
  );
}
/** antd 拥有锚点定位、Esc 和焦点归还；不覆盖内部 DOM。 */
export function AnchoredMenu(props: Omit<ComponentProps<typeof Dropdown>, 'trigger'>) {
  return <Dropdown {...props} trigger={['click']} autoFocus />;
}
