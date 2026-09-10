import { Button, Tooltip } from 'antd';
import { Settings2 } from 'lucide-react';
import { ProviderIcon } from '@/shared/ui/ProviderIcon.js';
import brandMark from '@/assets/xiangwai-white-background-mark.png';
import recipientStyles from './recipient-directory.module.css';
import type { ComposerRecipient, ComposerRecipients } from '@/shared/lib/recipient.js';
import { cx } from '@/shared/lib/cx.js';
import styles from '@/shared/ui/picker.module.css';

export function RecipientOptions(props: {
  options: readonly ComposerRecipient[];
  active: number;
  onHover: (index: number) => void;
  onPick: (option: ComposerRecipient) => void;
  port: ComposerRecipients | undefined;
}) {
  if (props.port === undefined) {
    return null;
  }
  return (
    <div className={styles.section}>
      <div className={recipientStyles.menuHeader}>
        <span className={styles.sectionLabel}>执行者</span>
        <Tooltip title="配置外部 Agent">
          <Button
            type="text"
            size="small"
            htmlType="button"
            aria-label="配置外部 Agent"
            icon={<Settings2 size={15} />}
            onClick={props.port.onConfigure}
          />
        </Tooltip>
      </div>
      {props.port.status === 'loading' ? (
        <div className={styles.notice} role="status">
          正在读取执行者列表…
        </div>
      ) : null}
      {props.port.status === 'failed' ? (
        <div className={styles.notice} role="alert">
          无法读取外部 Agent 配置。请重试或打开外部 Agent 配置。
          <Button type="link" onClick={props.port.onOpen}>
            重试
          </Button>
        </div>
      ) : null}
      {props.port.status === 'ready' && props.port.options.every((item) => item.id === '') ? (
        <div className={styles.notice}>暂无启用的外部 Agent，请在插件中添加或启用。</div>
      ) : null}
      {props.options.map((option, index) => (
        <Button
          key={option.id}
          type="text"
          htmlType="button"
          role="option"
          aria-selected={index === props.active}
          data-recipient-id={option.id}
          className={cx(styles.row, index === props.active && styles.rowActive)}
          onMouseEnter={() => props.onHover(index)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => props.onPick(option)}
        >
          <span
            className={recipientStyles.providerIcon}
            data-provider={option.id === '' ? 'topos' : option.provider}
            aria-hidden="true"
          >
            {option.id === '' ? (
              <img src={brandMark} width={22} height={22} alt="" />
            ) : (
              <ProviderIcon provider={option.provider ?? option.id} icon={option.icon} size={22} />
            )}
          </span>
          <span>{option.label}</span>
        </Button>
      ))}
    </div>
  );
}
