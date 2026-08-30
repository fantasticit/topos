import { useState } from 'react';
import { Button } from 'antd';
import { ChevronRight, Plus, Puzzle } from 'lucide-react';
import type { UiServicesFactory } from '@topos/ui-extension';
import { PluginMountPoint, useUiContributions } from './ui-extensions.js';
import { useDismiss } from './use-dismiss.js';
import { cx } from './cx.js';
import menu from './composer-menu.module.css';
import styles from './composer-plus.module.css';

/** 一级目录只认识贡献；二级面板及选择行为完整归插件所有。 */
export function ComposerPlus(props: {
  workspaceId: string;
  sessionId?: string | null | undefined;
  uiServices?: UiServicesFactory | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string>();
  const items = useUiContributions(
    'composer.plus',
    props.sessionId == null ? 'session-maybe' : 'session',
  ).filter((item) => item.placement !== 'commands');
  const close = (): void => {
    setOpen(false);
    setSelected(undefined);
    props.onOpenChange?.(false);
  };
  const root = useDismiss(open, close);
  const active = items.find((item) => item.id === selected);
  const input = { workspaceId: props.workspaceId, sessionId: props.sessionId ?? undefined, close };
  return (
    <div className={styles.wrap} ref={root}>
      <Button
        type="text"
        htmlType="button"
        data-skill-toggle="true"
        aria-expanded={open}
        aria-label="添加"
        icon={<Plus size={16} />}
        onClick={() => {
          if (open) {
            close();
          } else {
            setOpen(true);
            props.onOpenChange?.(true);
          }
        }}
      />
      {!open ? null : (
        <div className={styles.flyout}>
          <div className={cx(menu.panel, styles.categories)} data-plus-menu="true">
            {items.map((item) => (
              <Button
                key={item.id}
                type="text"
                block
                className={cx(menu.row, active?.id === item.id && menu.rowActive)}
                data-plus-item={item.id}
                onClick={() => setSelected(item.id)}
              >
                {item.mountIcon === undefined ? (
                  <Puzzle size={16} />
                ) : (
                  <PluginMountPoint
                    inline
                    contribution={{ ...item, mount: item.mountIcon }}
                    services={props.uiServices}
                  />
                )}
                <span className={menu.name}>{item.label}</span>
                <ChevronRight size={14} className={menu.trail ?? ''} />
              </Button>
            ))}
          </div>
          {active === undefined ? null : (
            <div className={styles.submenu}>
              <PluginMountPoint contribution={active} input={input} services={props.uiServices} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
