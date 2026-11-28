import { Dropdown } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { Ellipsis as DotsThree, ChevronRight } from '@topos/ui/icons.js';
import { useMemo, useState, type ReactNode } from 'react';

import type { MainRoute } from '@/app/routing/nav.js';
import nav from './nav-item.module.css';
import { SidebarTooltip } from './SidebarTooltip.js';

export interface SidebarPluginNavItem {
  readonly id: MainRoute;
  readonly title: string;
  readonly icon: ReactNode;
  readonly extension?: boolean;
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
        <Dropdown
          open={open}
          onOpenChange={setOpen}
          placement="bottomLeft"
          trigger={['click']}
          destroyOnHidden
          menu={{
            selectable: true,
            expandIcon: <ChevronRight size={14} aria-hidden="true" />,
            selectedKeys: [props.activeRoute],
            items: [
              ...overflow
                .filter((item) => !item.extension)
                .map((item) => ({
                  key: item.id,
                  label: item.title,
                  icon: item.icon,
                })),
              ...(overflow.some((item) => item.extension)
                ? [
                    {
                      key: 'extensions',
                      label: '扩展',
                      children: overflow
                        .filter((item) => item.extension)
                        .map((item) => ({
                          key: item.id,
                          label: item.title,
                          icon: item.icon,
                        })),
                    },
                  ]
                : []),
            ],
            onClick: ({ key }) => {
              props.onSelect(key);
              setOpen(false);
            },
          }}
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
            icon={<DotsThree size={15} />}
          >
            {props.collapsed ? undefined : '更多'}
          </Button>
        </Dropdown>
      ) : null}
    </>
  );
}
