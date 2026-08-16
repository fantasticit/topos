import { Button, Card, Empty, Modal, Tabs } from 'antd';
import { useState } from 'react';

import type { AssetKind } from './asset-commands.js';
import type { PluginRow } from './live-state.js';
import { TeamBoard, emptyBoard, type TeamBoardData } from './TeamBoard.js';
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
  workflows?: readonly string[];
  plugins?: readonly PluginRow[];
  teams?: readonly string[];
  board?: TeamBoardData;
  /**
   * 取一份资产的正文。**不给即点不开**——没有这个能力就别让卡片装成可点。
   */
  onReadAsset?: ((kind: AssetKind, name: string) => Promise<string | undefined>) | undefined;
  onWriteAsset?: ((kind: AssetKind, name: string, body: string) => void) | undefined;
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
  const teams = props.teams ?? [];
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
                ids={props.experts ?? []}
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
                ids={props.skills ?? []}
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
                ids={props.workflows ?? []}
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
            children: <PluginGrid plugins={props.plugins ?? []} />,
          },
          ...(teams.length > 0
            ? [
                {
                  key: 'teams',
                  label: <span data-tab="teams">团队</span>,
                  children: <TeamBoard board={props.board ?? emptyBoard()} />,
                },
              ]
            : []),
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

/**
 * 一份资产的正文编辑器。写在本文件里，不另开模块——避免再依赖工作区里未入库的文件。
 *
 * **必须说清写到哪一层。** 读到的很可能是内置的那一份，而保存**只写进当前工作区**。
 */
function AssetEditor(props: {
  kind: AssetKind;
  name: string;
  body: string;
  onSave: (body: string) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(props.body);
  return (
    <Modal
      open
      centered
      width={760}
      title={props.name}
      onCancel={props.onClose}
      footer={
        <Button type="primary" data-asset-save={props.name} onClick={() => props.onSave(draft)}>
          保存到当前工作区
        </Button>
      }
    >
      <div
        data-asset-editor={props.name}
        data-asset-editor-kind={props.kind}
        data-asset-write-scope="workspace"
      >
        <p className={styles.hint}>
          保存只写入当前工作区这一层。与内置或用户级的同名资产重名时，工作区这一份会盖住
          它们，而那两层原样不动。
        </p>
        <textarea
          data-asset-body="true"
          value={draft}
          onChange={(event) => {
            setDraft(event.currentTarget.value);
          }}
        />
      </div>
    </Modal>
  );
}

function AssetGrid(props: {
  kind: AssetKind;
  ids: readonly string[];
  onOpen?: (kind: AssetKind, name: string) => void;
}) {
  if (props.ids.length === 0) {
    return <Empty data-testid="asset-empty" data-asset-empty={props.kind} />;
  }
  const onOpen = props.onOpen;
  return (
    <div className={styles.grid}>
      {props.ids.map((id) => (
        <Card
          key={id}
          className={styles.card ?? ''}
          data-connector-card="true"
          data-connector-kind={props.kind}
          data-asset-id={id}
          {...(onOpen === undefined
            ? {}
            : {
                onClick: () => {
                  onOpen(props.kind, id);
                },
              })}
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
