import { Tabs } from 'antd';
import { useState } from 'react';

import type { AssetKind } from './asset-commands.js';
import { AssetEditor } from './AssetEditor.js';
import {
  CatalogTools,
  ExpertGrid,
  SkillCatalog,
  WorkflowGrid,
  catalogItemsOf,
} from './AssetCatalog.js';
import type { PluginRow } from './live-state.js';
import { TeamBoard } from './TeamBoard.js';
import { emptyBoard, type TeamBoardData } from './team-board-data.js';
import type { DispatchedExpert } from './team-experts.js';
import { PluginPane } from './PluginPane.js';
import type { PluginAuditView } from './plugin-commands.js';
import type { ListedAsset } from './live-state.js';
import styles from './app-panes.module.css';

/**
 * 起始页。**填过称呼就用它打招呼**——引导页问的那一句，用户在这里第一次看到回报；
 * 没填过（或跳过了）就退回产品名，不编一个"朋友""亲"出来。
 */
export function Launchpad(props: { userName?: string | undefined }) {
  const name = (props.userName ?? '').trim();
  return (
    <section data-view="launchpad" data-empty-thread="false" className={styles.launchpad}>
      <h1 className={styles.title} data-launchpad-greeting={name === '' ? 'none' : name}>
        {name === '' ? 'Topos' : `${name}，今天做点什么？`}
      </h1>
      <p className={styles.hint}>@ 引用 · / 调用技能与专家</p>
    </section>
  );
}

export function ConnectorsPane(props: {
  /** 技能与专家带描述：一排光秃秃的标识符看不出各是干什么的。 */
  skills?: readonly ListedAsset[];
  experts?: readonly ListedAsset[];
  /** 工作流只有名字：`workflow.list` 扫目录（坏模板也要列出来），拿不到描述。 */
  workflows?: readonly string[];
  plugins?: readonly PluginRow[];
  teams?: readonly string[];
  board?: TeamBoardData;
  /**
   * 这次会话里派出去的专家。**独立于 `teams`**：没配团队也可能派出一整个专家团，
   * 而那正是用户最想看到"人都在哪"的时刻。
   */
  dispatched?: readonly DispatchedExpert[];
  /**
   * 取一份资产的正文。**不给即点不开**——没有这个能力就别让卡片装成可点。
   */
  onReadAsset?: ((kind: AssetKind, name: string) => Promise<string | undefined>) | undefined;
  onWriteAsset?: ((kind: AssetKind, name: string, body: string) => void) | undefined;
  /** 审计一个插件。**不给即给不出启用入口**——没看过声明就批，等于没有门禁。 */
  onAuditPlugin?: ((id: string) => Promise<PluginAuditView | undefined>) | undefined;
  onSetPluginEnabled?: ((id: string, enabled: boolean) => void) | undefined;
  /** 从工作流路由进来时默认停在流程这一档，否则停在第一档。 */
  defaultTab?: 'experts' | 'skills' | 'workflows' | 'plugins';
}) {
  const [tab, setTab] = useState<string>(props.defaultTab ?? 'experts');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ kind: AssetKind; name: string; body: string } | null>(
    null,
  );
  const openAsset = (kind: AssetKind, name: string): void => {
    void openAssetEditor(kind, name, props.onReadAsset, setEditing);
  };
  const editable = props.onReadAsset !== undefined;
  const onOpen = editable ? { onOpen: openAsset } : {};
  const teams = props.teams ?? [];
  const dispatched = props.dispatched ?? [];
  const listed = catalogItemsOf(
    props.experts ?? [],
    props.skills ?? [],
    namedOnly(props.workflows ?? []),
    query,
  );
  return (
    <section data-view="connectors">
      <Tabs
        activeKey={tab}
        onChange={setTab}
        tabBarExtraContent={
          <CatalogTools
            tab={tab}
            query={query}
            onQuery={setQuery}
            installed={(props.skills ?? []).length}
            {...(props.onWriteAsset === undefined
              ? {}
              : {
                  onAddSkill: () => {
                    setEditing({ kind: 'skill', name: '', body: '' });
                  },
                })}
          />
        }
        items={[
          {
            key: 'experts',
            label: <span data-tab="experts">专家</span>,
            children: <ExpertGrid items={listed.experts} {...onOpen} />,
          },
          {
            key: 'skills',
            label: <span data-tab="skills">技能</span>,
            children: <SkillCatalog items={listed.skills} {...onOpen} />,
          },
          {
            key: 'workflows',
            label: <span data-tab="workflows">流程</span>,
            children: <WorkflowGrid items={listed.workflows} {...onOpen} />,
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
                {...(props.onAuditPlugin === undefined ? {} : { onAudit: props.onAuditPlugin })}
                {...(props.onSetPluginEnabled === undefined
                  ? {}
                  : { onSetEnabled: props.onSetPluginEnabled })}
              />
            ),
          },
          ...(teams.length > 0 || dispatched.length > 0
            ? [
                {
                  key: 'teams',
                  label: <span data-tab="teams">团队</span>,
                  children: <TeamBoard board={props.board ?? emptyBoard()} experts={dispatched} />,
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
          onSave={(body, name) => {
            setEditing(null);
            props.onWriteAsset?.(editing.kind, name, body);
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

/** 只有名字的那类（工作流）借道同一个网格：一处渲染，四个页签长得一样。 */
function namedOnly(names: readonly string[]): readonly ListedAsset[] {
  return names.map((name) => ({ name }));
}
