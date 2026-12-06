import { Children, isValidElement, useId, type ComponentProps, type ReactNode } from 'react';
import { Dropdown, Input as AntInput, Select, Segmented, Radio, Tooltip as AntTooltip } from 'antd';
import { ICON_SIZE, Search as MagnifyingGlass } from '../../icons.js';
import { Button, Slider } from '../../controls.js';
import styles from './v6-controls.module.css';
import { PaneTabs } from './PaneTabs.js';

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
      size="middle"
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
/** 交互与键盘行为交给 antd，外层只表达信息层级。 */
export function ChoiceStrip({ kind = 'segment', ...props }: ChoiceStripProps) {
  const items = props.items.map((item) => ({
    value: item.id,
    label: (
      <>
        {item.label}
        {item.count === undefined ? null : <span className={styles.count}>{item.count}</span>}
      </>
    ),
    disabled: item.disabled === true,
  }));
  let control: ReactNode = (
    <Segmented
      aria-label={props.label}
      value={props.value}
      onChange={props.onChange}
      options={items}
    />
  );
  if (kind === 'tabs') {
    control = (
      <PaneTabs
        activeKey={props.value}
        onChange={props.onChange}
        items={items.map((item) => ({
          key: item.value,
          label: item.label,
          disabled: item.disabled,
        }))}
      />
    );
  }
  if (kind === 'filter') {
    control = (
      <Radio.Group
        aria-label={props.label}
        value={props.value}
        onChange={(event) => props.onChange(String(event.target.value))}
        options={items}
        optionType="button"
      />
    );
  }
  return (
    <div className={styles.choices} data-kind={kind} aria-label={props.label}>
      {control}
    </div>
  );
}

/** 状态以文字和描边共同表达，插件界面与宿主使用相同徽标。 */
export function StatusBadge(props: { readonly children: ReactNode }) {
  return (
    <span role="status" className={styles.statusBadge}>
      {props.children}
    </span>
  );
}

/** 多分节共享一处间距，避免容器 gap 与分节 padding 叠加。 */
export function SettingsStack(props: {
  readonly children: ReactNode;
  readonly className?: string | undefined;
}) {
  return <div className={`${styles.sectionStack} ${props.className ?? ''}`}>{props.children}</div>;
}

export function SettingsSection(props: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly children: ReactNode;
  readonly id?: string;
  readonly framed?: boolean;
}) {
  return (
    <section className={styles.group} data-settings-section={props.id ?? ''} tabIndex={-1}>
      <header className={styles.groupHeading}>
        <h2>{props.title}</h2>
        {props.description === undefined ? null : <p>{props.description}</p>}
      </header>
      <div
        data-wallpaper-surface={props.framed === false ? undefined : true}
        className={props.framed === false ? styles.groupContent : styles.rows}
      >
        {props.children}
      </div>
    </section>
  );
}
export const SettingsGroup = SettingsSection;

/** 设置分节内的空态与提示沿用说明层级，不使用集合空态的大标题。 */
export function SettingsHint(props: { readonly children: ReactNode }) {
  return (
    <p className={styles.settingsHint} data-settings-hint>
      {props.children}
    </p>
  );
}

export function SettingsRow(props: {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly children: ReactNode;
  readonly htmlFor?: string;
  readonly density?: 'regular' | 'compact';
  /** 设置搜索的直达锚点：与页面注册的条目级搜索项 `id` 对应。 */
  readonly searchId?: string;
}) {
  return (
    <div
      className={styles.row}
      data-density={props.density ?? 'regular'}
      data-settings-item={props.searchId}
    >
      <div>
        <label htmlFor={props.htmlFor}>{props.title}</label>
        {props.description === undefined ? null : <p>{props.description}</p>}
      </div>
      <div className={styles.rowControl}>{props.children}</div>
    </div>
  );
}
export interface TextFieldProps extends Omit<ComponentProps<typeof AntInput>, 'size'> {
  readonly label: string;
  readonly error?: string;
}
export function TextField({ label, error, id, ...props }: TextFieldProps) {
  const generated = useId();
  const field = id ?? generated;
  return (
    <div className={styles.field}>
      <label htmlFor={field}>{label}</label>
      <AntInput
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
  props: Omit<ComponentProps<typeof AntInput>, 'type'> & { readonly label: string },
) {
  const { label, className, ...input } = props;
  return (
    <AntInput
      {...input}
      type="search"
      aria-label={label}
      className={`${styles.search} ${className ?? ''}`}
      prefix={<MagnifyingGlass size={ICON_SIZE.chrome} aria-hidden="true" />}
    />
  );
}
export function TextAreaField(
  props: ComponentProps<typeof AntInput.TextArea> & {
    readonly label: string;
    readonly error?: string;
  },
) {
  const { label, error, id, ...input } = props;
  const generated = useId();
  const field = id ?? generated;
  return (
    <div className={styles.field}>
      <label htmlFor={field}>{label}</label>
      <AntInput.TextArea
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
export interface SelectFieldProps extends Pick<
  ComponentProps<'select'>,
  | 'id'
  | 'children'
  | 'value'
  | 'defaultValue'
  | 'disabled'
  | 'className'
  | 'style'
  | 'autoFocus'
  | 'aria-label'
  | 'aria-describedby'
  | 'aria-labelledby'
  | 'aria-invalid'
> {
  readonly label: string;
  readonly onChange?: (event: { target: { value: string } }) => void;
}
/** 兼容既有 option 调用方，选择、弹层与键盘均由 antd 处理。 */
export function SelectField({
  label,
  id,
  children,
  value,
  defaultValue,
  onChange,
  ...props
}: SelectFieldProps) {
  const generated = useId();
  const field = id ?? generated;
  return (
    <div className={styles.field}>
      <label htmlFor={field}>{label}</label>
      <Select
        id={field}
        aria-label={label}
        disabled={props.disabled === true}
        className={props.className ?? ''}
        style={props.style ?? {}}
        autoFocus={props.autoFocus === true}
        {...Object.fromEntries(
          Object.entries(props).filter(
            ([key]) => key.startsWith('data-') || key.startsWith('aria-'),
          ),
        )}
        {...(value === undefined ? {} : { value: String(value) })}
        {...(defaultValue === undefined ? {} : { defaultValue: String(defaultValue) })}
        options={selectOptions(children)}
        onChange={(next: string) => onChange?.({ target: { value: next } })}
      />
    </div>
  );
}
function selectOptions(
  children: ReactNode,
): { value: string; label: ReactNode; disabled: boolean }[] {
  return Children.toArray(children).flatMap((child) => {
    if (
      !isValidElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>(child)
    ) {
      return [];
    }
    if (child.type !== 'option') {
      return selectOptions(child.props.children);
    }
    return [
      {
        value: String(child.props.value ?? ''),
        label: child.props.children,
        disabled: child.props.disabled === true,
      },
    ];
  });
}
/** antd 拥有锚点定位、Esc 和焦点归还；不覆盖内部 DOM。 */
export function AnchoredMenu(props: Omit<ComponentProps<typeof Dropdown>, 'trigger'>) {
  return <Dropdown {...props} trigger={['click']} autoFocus />;
}
