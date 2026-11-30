import { Badge, Button, Dropdown } from 'antd';
import { Ellipsis } from '@topos/ui/icons.js';
import { IdentityAvatar } from '@topos/ui/v6.js';
import type { PluginSidebarItem } from '@topos/plugin-contract';
import styles from './sidebar-sections.module.css';

export function SidebarSectionItem({
  item,
  disabled,
  selected,
  onOpen,
  onAction,
  error,
  onRetry,
}: {
  onAction?: ((action: NonNullable<PluginSidebarItem['actions']>[number]) => void) | undefined;
  item: PluginSidebarItem;
  disabled?: boolean;
  error?: string | undefined;
  onRetry?: (() => void) | undefined;
  selected: boolean;
  onOpen: (input: Readonly<Record<string, unknown>>) => void;
}) {
  const menu = {
    items: item.actions?.map((one) => ({ key: one.key, label: one.title })) ?? [],
    onClick: ({ key }: { key: string }) => {
      const action = item.actions?.find((one) => one.key === key);
      if (action) {
        if (onAction) {
          onAction(action);
        } else {
          onOpen(action.input);
        }
      }
    },
  };
  return (
    <Dropdown trigger={['contextMenu']} menu={menu} disabled={!item.actions?.length}>
      <div
        className={styles.itemRow}
        data-selected={selected}
        data-sidebar-row={item.key}
        aria-busy={disabled ?? false}
      >
        <button
          type="button"
          aria-disabled={disabled ?? false}
          className={styles.item ?? ''}
          data-sidebar-item={item.key}
          aria-current={selected ? 'page' : undefined}
          onClick={() => {
            if (!disabled) {
              onOpen(item.input);
            }
          }}
        >
          <IdentityAvatar name={item.title} src={item.avatar} size={48} />
          <span className={styles.text}>
            <span className={styles.identity}>
              <strong>{item.title}</strong>
              {item.updatedAt === undefined ? null : <time>{relativeTime(item.updatedAt)}</time>}
            </span>
            <small title={error}>{error ?? (disabled ? '正在打开…' : item.summary)}</small>
          </span>
          {item.unread ? <Badge count={item.unread} /> : null}
        </button>
        <div className={styles.feedback} role={error ? 'alert' : undefined} aria-label={error}>
          {error ? (
            <Button type="text" size="small" disabled={disabled ?? false} onClick={onRetry}>
              重试
            </Button>
          ) : null}
        </div>
        {item.actions?.length ? (
          <Dropdown trigger={['click']} menu={menu}>
            <Button
              className={styles.itemMenu ?? ''}
              type="text"
              aria-label={`${item.title}操作`}
              icon={<Ellipsis size={14} />}
            />
          </Dropdown>
        ) : null}
      </div>
    </Dropdown>
  );
}
function relativeTime(at: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - at) / 60000));
  if (minutes < 1) {
    return '刚刚';
  }
  if (minutes < 60) {
    return `${minutes} 分钟`;
  }
  if (minutes < 1440) {
    return `${Math.floor(minutes / 60)} 小时`;
  }
  return `${Math.floor(minutes / 1440)} 天`;
}
