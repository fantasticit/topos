import { Tooltip } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { SlidersVertical as Sliders } from '@topos/ui/icons.js';
import { useId } from 'react';

import rowAction from '@/shared/ui/row-action.module.css';
import styles from './plugin-config-button.module.css';

/** 按钮只需要的那三样；数据层的 `PluginConfigEntry` 结构上满足它（ui 层不得依赖 data 层）。 */
export interface PluginConfigTarget {
  readonly pluginId: string;
  readonly title: string;
  readonly active: boolean;
}

const INACTIVE_REASON = '插件未启用，启用后才能配置。';

/**
 * 插件卡行末唯一的「配置」入口（topos-plugin-config-subpage R2）：模型与插件自己的设置都在二级页里。
 * 插件未启用时按钮禁用，原因既在悬停提示里，也以 `aria-describedby` 交给辅助技术。
 */
export function PluginConfigButton(props: {
  readonly entry: PluginConfigTarget;
  readonly onOpen: (pluginId: string) => void;
}) {
  const { entry } = props;
  const reasonId = useId();
  const disabled = !entry.active;
  const button = (
    <Button
      className={rowAction.rowAction ?? ''}
      data-row-action="true"
      data-plugin-config-open={entry.pluginId}
      icon={<Sliders size={14} />}
      disabled={disabled}
      aria-label={`配置「${entry.title}」`}
      {...(disabled ? { 'aria-describedby': reasonId } : {})}
      onClick={() => props.onOpen(entry.pluginId)}
    >
      配置
    </Button>
  );
  if (!disabled) {
    return button;
  }
  return (
    <Tooltip title={INACTIVE_REASON}>
      <span className={styles.wrap} data-plugin-config-disabled="true">
        {button}
        <span id={reasonId} className={styles.reason}>
          {INACTIVE_REASON}
        </span>
      </span>
    </Tooltip>
  );
}
