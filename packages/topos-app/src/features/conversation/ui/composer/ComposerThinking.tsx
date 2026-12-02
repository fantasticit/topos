import { ActionButton, ChoiceStrip } from '@topos/ui/v6.js';
import styles from './composer-thinking.module.css';
import { thinkingLabel, thinkingOptions, type ThinkingConfig } from '@topos/core/thinking';

export function ComposerThinking(props: {
  invalid?: boolean | undefined;
  config: ThinkingConfig | undefined;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  onConfigure: () => void;
}) {
  const { config, value } = props;
  if (props.invalid === true) {
    return <ActionButton onClick={props.onConfigure}>思考配置无效，请打开模型设置</ActionButton>;
  }
  if (config === undefined || config.kind === 'fixed') {
    return null;
  }
  return (
    <div className={styles.group}>
      <span className={styles.title}>思考档位</span>
      <ChoiceStrip
        label="思考档位"
        value={value === undefined ? 'default' : `option:${value}`}
        onChange={(next) =>
          props.onChange(next === 'default' ? undefined : next.slice('option:'.length))
        }
        items={[
          { id: 'default', label: '默认' },
          ...thinkingOptions(config).map((option) => ({
            id: `option:${option.value}`,
            label: thinkingLabel(option),
          })),
        ]}
      />
    </div>
  );
}
