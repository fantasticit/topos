import { Card, Empty, Tabs } from 'antd';
import { useState } from 'react';

import { AssetEditor } from './AssetEditor.js';
import type { AssetKind } from './asset-commands.js';
import { PluginPane } from './PluginPane.js';
import type { PluginAuditView } from './plugin-commands.js';
import type { ListedAsset, PluginRow } from './live-state.js';
import styles from './app-panes.module.css';
import { cx } from './cx.js';

export function Launchpad() {
  return (
    <section data-view="launchpad" data-empty-thread="false" className={styles.launchpad}>
      <h1 className={styles.title}>Topos</h1>
      <p className={styles.hint}>@ 引用 · / 调用技能与指令</p>
    </section>
  );
}

export function ConnectorsPane(props: {
  skills?: readonly ListedAsset[];
  experts?: readonly ListedAsset[];
  /**
   * 工作区里的流程模板。**含解析不了的那些**——用户得看得见才改得动。
   *
   * 只有名字：它走扫目录那条路，正是为了让坏模板也露面。
   */
  workflows?: readonly string[];
  plugins?: readonly PluginRow[];
  /**
   * 取一份资产的正文。**不给即点不开**——没有这个能力就别让卡片装成可点。
   */
  onReadAsset?: ((kind: AssetKind, name: string) => Promise<string | undefined>) | undefined;
  onWriteAsset?: ((kind: AssetKind, name: string, body: string) => void) | undefined;
  onAuditPlugin?: ((id: string) => Promise<PluginAuditView | undefined>) | undefined;
  onSetPluginEnabled?: ((id: string, enabled: boolean) => void) | undefined;
  /** 从工作流路由进来时默认停在流程这一档，否则停在第一档。 */
  defaultTab?: 'experts' | 'skills' | 'workflows' | 'plugins';
}) {
  const [editing, setEditing] = useState<{ kind: AssetKind; name: string; body: string } | null>(
    null,
  );
  const openAsset = (kind: AssetKind, name: string): void => {
    void openAssetEditor(kind, name, props.onReadAsset, setEditing);
  };
  const editable = props.onReadAsset !== undefined;
  return (
    <section data-view="connectors">
      <Tabs
        defaultActiveKey={props.defaultTab ?? 'experts'}
        items={[
          {
            key: 'experts',
            label: <span data-tab="experts">专家</span>,
            children: (
              <AssetGrid
                kind="expert"
                items={props.experts ?? []}
                {...(editable ? { onOpen: openAsset } : {})}
              />
            ),
          },
          {
            key: 'skills',
            label: <span data-tab="skills">技能</span>,
            children: (
              <AssetGrid
                kind="skill"
                items={props.skills ?? []}
                {...(editable ? { onOpen: openAsset } : {})}
              />
            ),
          },
          {
            key: 'workflows',
            label: <span data-tab="workflows">流程</span>,
            children: (
              <AssetGrid
                kind="workflow"
                items={namedOnly(props.workflows ?? [])}
                {...(editable ? { onOpen: openAsset } : {})}
              />
            ),
          },
          {
            key: 'plugins',
            label: (
              <span data-tab="plugins" data-audit-before-enable="true">
                插件
              </span>
            ),
            children: (
              <PluginPane
                plugins={props.plugins ?? []}
                onAudit={props.onAuditPlugin}
                onSetEnabled={props.onSetPluginEnabled}
              />
            ),
          },
        ]}
      />
      {editing === null ? null : (
        <AssetEditor
          kind={editing.kind}
          name={editing.name}
          body={editing.body}
          onSave={(body) => {
            setEditing(null);
            props.onWriteAsset?.(editing.kind, editing.name, body);
          }}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      <div data-store="false" data-remote-catalog="false" hidden />
    </section>
  );
}

/**
 * 读到正文才打开编辑器。
 *
 * **读不到就不开**：弹一个空的编辑器等于给用户递上一把刀——他点一下保存，
 * 那份资产就被一个空文件盖掉了。
 */
async function openAssetEditor(
  kind: AssetKind,
  name: string,
  read: ((kind: AssetKind, name: string) => Promise<string | undefined>) | undefined,
  setEditing: (value: { kind: AssetKind; name: string; body: string }) => void,
): Promise<void> {
  const body = await read?.(kind, name);
  if (body === undefined) {
    return;
  }
  setEditing({ kind, name, body });
}

/** 只有名字的那一类（工作流）借道同一个网格。 */
function namedOnly(names: readonly string[]): ListedAsset[] {
  return names.map((name) => ({ name }));
}

/**
 * 一格一份资产：名字 + 一句话适用时机。
 *
 * **描述缺省时这一条照常显示。** 抠不出描述不等于它不存在——工作区里躺着用户手写的、
 * 没有 frontmatter 的技能，把它藏起来等于让它彻底消失。
 */
function AssetGrid(props: {
  kind: AssetKind;
  items: readonly ListedAsset[];
  /** 点开看正文。不给即卡片不可点。 */
  onOpen?: (kind: AssetKind, name: string) => void;
}) {
  if (props.items.length === 0) {
    // 空态说清**是哪一类**空了：一个泛化的"暂无数据"在四个页签之间没有区别。
    return <Empty data-testid="asset-empty" data-asset-empty={props.kind} />;
  }
  const kind = props.kind;
  const onOpen = props.onOpen;
  return (
    <div className={styles.grid}>
      {props.items.map((item) => (
        <Card
          key={item.name}
          className={cx(styles.card, onOpen === undefined ? undefined : styles.clickable)}
          data-connector-card="true"
          data-connector-kind={kind}
          data-testid="asset-id"
          data-asset-id={item.name}
          {...(item.description === undefined
            ? {}
            : { 'data-asset-description': item.description })}
          {...(onOpen === undefined
            ? {}
            : {
                onClick: () => {
                  onOpen(kind, item.name);
                },
              })}
        >
          <span className={styles.assetName}>{item.name}</span>
          {item.description === undefined ? null : (
            <span className={styles.assetSummary}>{item.description}</span>
          )}
        </Card>
      ))}
    </div>
  );
}
