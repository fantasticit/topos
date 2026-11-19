import { Popover } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { Check, DotsThree } from '@phosphor-icons/react';
import { useMemo, useState, type ReactNode } from 'react';

import type { MainRoute } from '@/app/routing/nav.js';
import nav from './nav-item.module.css';
import styles from './sidebar-plugin-navigation.module.css';
import { SidebarTooltip } from './SidebarTooltip.js';

export interface SidebarPluginNavItem {
  readonly id: MainRoute;
  readonly title: string;
  readonly icon: ReactNode;
  readonly primary?: boolean;
  readonly order?: number | undefined;
}

/**
 * 把插件目录投影进侧栏。平台只认识 placement，不认识任何插件或页面身份。
 * primary 项保持一级；其余项聚合到同一个动态菜单，避免插件数量决定侧栏高度。
 */
export function SidebarPluginNavigation(props: {
  readonly items: readonly SidebarPluginNavItem[];
  readonly activeRoute: MainRoute;
  readonly collapsed: boolean;
  readonly onSelect: (route: MainRoute) => void;
}) {
  const [open, setOpen] = useState(false);
  const primary = useMemo(() => props.items.filter((item) => item.primary === true), [props.items]);
  const overflow = useMemo(
    () => props.items.filter((item) => item.primary !== true),
    [props.items],
  );
  const overflowActive = overflow.some((item) => item.id === props.activeRoute);

  return (
    <>
      {primary.map((item) => (
        <SidebarTooltip active={props.collapsed} title={item.title} key={item.id}>
          <Button
            type="text"
            htmlType="button"
            block={!props.collapsed}
            className={nav.item ?? ''}
            data-nav={item.id}
            data-nav-route={item.id}
            data-active={String(props.activeRoute === item.id)}
            aria-label={item.title}
            icon={item.icon}
            onClick={() => props.onSelect(item.id)}
          >
            {props.collapsed ? undefined : item.title}
          </Button>
        </SidebarTooltip>
      ))}
      {overflow.length > 0 ? (
        <Popover
          open={open}
          onOpenChange={setOpen}
          placement="rightTop"
          trigger="click"
          destroyOnHidden
          content={
            <div className={styles.menu} role="menu" aria-label="更多插件页面">
              {overflow.map((item) => {
                const active = props.activeRoute === item.id;
                return (
                  <Button
                    key={item.id}
                    type="text"
                    htmlType="button"
                    block
                    role="menuitem"
                    className={styles.menuItem ?? ''}
                    data-nav-route={item.id}
                    data-active={String(active)}
                    aria-current={active ? 'page' : undefined}
                    icon={item.icon}
                    onClick={() => {
                      props.onSelect(item.id);
                      setOpen(false);
                    }}
                  >
                    <span className={styles.menuTitle}>{item.title}</span>
                    <Check className={styles.check} size={14} aria-hidden />
                  </Button>
                );
              })}
            </div>
          }
        >
          <Button
            type="text"
            htmlType="button"
            block={!props.collapsed}
            className={nav.item ?? ''}
            data-nav="more"
            data-nav-more="true"
            data-active={String(overflowActive)}
            aria-label="更多"
            aria-current={overflowActive ? 'page' : undefined}
            aria-haspopup="menu"
            aria-expanded={open}
            icon={<DotsThree size={18} weight="bold" />}
          >
            {props.collapsed ? undefined : '更多'}
          </Button>
        </Popover>
      ) : null}
    </>
  );
}
