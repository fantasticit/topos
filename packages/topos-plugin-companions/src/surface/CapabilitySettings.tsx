import { useEffect, useState } from 'react';
import { Button, Spin, Switch } from 'antd';
import { TOOL_CATEGORIES, toolCatalogPresentation } from '@topos/ui/tool-catalog.js';
import { SettingsGroup } from '@topos/ui/v6.js';
import type { CompanionPort } from './port.js';
import styles from './surface.module.css';
import capabilityStyles from './capability-settings.module.css';

type ToolItem = {
  id: string;
  name: string;
  available: boolean;
  toolNames?: string[];
  unavailableReason?: string;
};
/** 白名单草稿由资料页统一串行保存；工具目录只表达当前全局状态。 */
export function CapabilitySettings({
  port,
  tools,
  onChange,
}: {
  port: CompanionPort;
  tools: string[] | null;
  onChange: (tools: string[] | null) => void;
}) {
  const [available, setAvailable] = useState<ToolItem[]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    setFailed(false);
    setAvailable(undefined);
    void port.read<ToolItem[]>('companions.tools').then(
      (items) => {
        if (current) {
          setAvailable(items);
        }
      },
      () => {
        if (current) {
          setFailed(true);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [port, retry]);
  const effective =
    available?.filter((one) => one.available).flatMap((one) => one.toolNames ?? [one.id]) ?? [];
  const selected = tools ?? effective;
  function toggle(one: ToolItem, checked: boolean) {
    const names = one.toolNames ?? [one.id];
    const next = selected.filter((name) => effective.includes(name) && !names.includes(name));
    onChange([...new Set(checked ? [...next, ...names] : next)]);
  }
  return (
    <SettingsGroup
      framed={false}
      title="可用工具与插件"
      description="仅对当前伙伴生效，下次运行使用新设置。全局不可用的能力无法开启。"
    >
      <div className={styles.listRow}>
        <span>{tools === null ? '跟随全局' : '独立设置'}</span>
        {tools !== null ? <Button onClick={() => onChange(null)}>恢复跟随全局</Button> : null}
      </div>
      {failed ? (
        <p role="alert">
          工具目录读取失败，请重试。
          <Button onClick={() => setRetry((value) => value + 1)}>重试</Button>
        </p>
      ) : null}
      {available === undefined && !failed ? <Spin /> : null}
      {available?.length === 0 ? <p>当前宿主未提供可用工具目录。</p> : null}
      <div className={styles.toolGroups}>
        {TOOL_CATEGORIES.map((group) => {
          const items =
            available?.filter(
              (one) => toolCatalogPresentation(one.id, one.name).category === group.id,
            ) ?? [];
          return items.length ? (
            <section key={group.id}>
              <h3>{group.title}</h3>
              <div className={styles.toolList}>
                {items.map((one) => {
                  const title = toolCatalogPresentation(one.id, one.name).title;
                  const reasonId = `capability-${one.id}`;
                  return (
                    <div className={`${styles.listRow} ${capabilityStyles.row}`} key={one.id}>
                      <div>
                        <span>{title}</span>
                        {!one.available ? (
                          <p id={reasonId}>
                            {one.unavailableReason ??
                              '全局设置中已关闭或当前不可用，请先检查全局设置。'}
                          </p>
                        ) : null}
                      </div>
                      <Switch
                        aria-label={title}
                        aria-describedby={one.available ? undefined : reasonId}
                        checked={
                          one.available &&
                          (one.toolNames ?? [one.id]).every((name) => selected.includes(name))
                        }
                        disabled={!one.available}
                        onChange={(checked) => toggle(one, checked)}
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null;
        })}
      </div>
    </SettingsGroup>
  );
}
