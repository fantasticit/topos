import { AnchoredMenu, ActionButton } from '@topos/ui/v6.js';
import { Brain, ChevronDown as CaretDown, Check } from '@topos/ui/icons.js';
import { thinkingLabel, thinkingOptions, type ThinkingConfig } from '@topos/core/thinking';

import styles from '@/shared/ui/composer-menu.module.css';
import thinkingStyles from './composer-thinking.module.css';

export function ComposerThinking(props: {
  invalid?: boolean | undefined;
  config: ThinkingConfig | undefined;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  onConfigure: () => void;
}) {
  const { config, value } = props;
  if (props.invalid === true) {
    return (
      <ActionButton
        emphasis="tool"
        type="text"
        className={styles.pill ?? ''}
        data-composer-thinking
        title="思考：需要配置"
        onClick={props.onConfigure}
      >
        <Brain
          size={14}
          className={thinkingStyles.compactIcon ?? ''}
          data-composer-compact-icon="true"
        />
        <span className={styles.label}>思考：需要配置</span>
      </ActionButton>
    );
  }
  if (config === undefined || config.kind === 'fixed') {
    return null;
  }
  const options = thinkingOptions(config);
  const selected = options.find((item) => item.value === (value ?? config.defaultValue));
  const defaultOption = options.find((item) => item.value === config.defaultValue);
  const currentLabel = selected === undefined ? '请重新选择' : thinkingLabel(selected);
  const iconOf = (active: boolean) =>
    active ? <Check size={14} /> : <span className={thinkingStyles.checkSpace} />;
  const items = [
    {
      key: 'default',
      icon: iconOf(value === undefined),
      label: (
        <span className={thinkingStyles.defaultRow}>
          跟随模型默认<span>{defaultOption === undefined ? '' : thinkingLabel(defaultOption)}</span>
        </span>
      ),
    },
    { type: 'divider' as const },
    ...options.map((item) => ({
      key: `option:${item.value}`,
      icon: iconOf(value === item.value),
      label: thinkingLabel(item),
    })),
    { type: 'divider' as const },
    { key: 'settings', label: '模型设置…' },
  ];
  return (
    <AnchoredMenu
      placement="topRight"
      classNames={{ root: thinkingStyles.menu ?? '' }}
      menu={{
        items,
        onClick: ({ key }) => {
          if (key === 'settings') {
            props.onConfigure();
          } else {
            props.onChange(key === 'default' ? undefined : key.slice('option:'.length));
          }
        },
      }}
    >
      <ActionButton
        emphasis="tool"
        type="text"
        className={styles.pill ?? ''}
        data-composer-thinking
        aria-label={`思考：${currentLabel}`}
        title={`思考：${currentLabel}`}
      >
        <Brain
          size={14}
          className={thinkingStyles.compactIcon ?? ''}
          data-composer-compact-icon="true"
        />
        <span className={styles.label}>
          思考：
          {config.kind === 'toggle' || selected?.off === true
            ? currentLabel.replace('思考', '')
            : currentLabel}
        </span>
        <CaretDown size={14} />
      </ActionButton>
    </AnchoredMenu>
  );
}
