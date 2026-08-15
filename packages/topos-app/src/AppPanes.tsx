import { Button, Card, Empty, Tabs } from 'antd';
import { Plus, Timer } from 'lucide-react';

import type { PluginRow } from './live-state.js';
import styles from './app-panes.module.css';

export function Launchpad() {
  return (
    <section data-view="launchpad" data-empty-thread="false" className={styles.launchpad}>
      <h1 className={styles.title}>Topos</h1>
      <p className={styles.hint}>@ 引用 · / 调用技能与指令</p>
    </section>
  );
}

export function ConnectorsPane(props: {
  skills?: readonly string[];
  experts?: readonly string[];
  plugins?: readonly PluginRow[];
}) {
  return (
    <section data-view="connectors">
      <Tabs
        items={[
          {
            key: 'experts',
            label: <span data-tab="experts">专家</span>,
            children: <AssetGrid kind="expert" ids={props.experts ?? []} />,
          },
          {
            key: 'skills',
            label: <span data-tab="skills">技能</span>,
            children: <AssetGrid kind="skill" ids={props.skills ?? []} />,
          },
          {
            key: 'plugins',
            label: (
              <span data-tab="plugins" data-audit-before-enable="true">
                插件
              </span>
            ),
            children: <PluginGrid plugins={props.plugins ?? []} />,
          },
        ]}
      />
      <div data-store="false" data-remote-catalog="false" hidden />
    </section>
  );
}

export function WorkflowsPane() {
  return (
    <section data-view="workflows" className={styles.workflows}>
      <div data-workflow-empty="true" className={styles.empty}>
        <Timer size={40} />
        <Button type="default" data-workflow-add="true" icon={<Plus size={14} />}>
          添加工作流
        </Button>
      </div>
    </section>
  );
}

function AssetGrid(props: { kind: 'expert' | 'skill'; ids: readonly string[] }) {
  if (props.ids.length === 0) {
    return <Empty />;
  }
  return (
    <div className={styles.grid}>
      {props.ids.map((id) => (
        <Card
          key={id}
          className={styles.card ?? ''}
          data-connector-card="true"
          data-connector-kind={props.kind}
          data-asset-id={id}
        >
          {id}
        </Card>
      ))}
    </div>
  );
}

function PluginGrid(props: { plugins: readonly PluginRow[] }) {
  if (props.plugins.length === 0) {
    return <Empty />;
  }
  return (
    <div className={styles.grid}>
      {props.plugins.map((plugin) => (
        <Card
          key={plugin.id}
          className={styles.card ?? ''}
          data-connector-card="true"
          data-connector-kind="plugin"
          data-plugin={plugin.id}
          data-plugin-enabled={String(plugin.enabled)}
        >
          {plugin.id}
        </Card>
      ))}
    </div>
  );
}
