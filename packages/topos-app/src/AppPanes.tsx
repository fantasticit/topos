import { Button, Tabs } from 'antd';
import { Wrench } from 'lucide-react';
import { useState } from 'react';

import type { AssetKind } from './asset-commands.js';
import { AssetEditor } from './AssetEditor.js';
import { CatalogTools, SkillCatalog, catalogItemsOf } from './AssetCatalog.js';
import type { CapabilityRow } from './live-state.js';
import { TeamCatalog } from './TeamCatalog.js';
import { CapabilityPane } from './CapabilityPane.js';
import { KernelPluginPane } from './KernelPluginPane.js';
import type { KernelPluginListing } from './kernel-plugin-commands.js';
import { PLUGIN_DEV_SKILL } from './plugin-dev.js';
import { SkillInstaller } from './SkillInstaller.js';
import type { InstallSkill } from './skill-install.js';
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
  /**
   * 九个能力块。**与内核级插件分开的字段**，不是同一张表的两半——见 `CapabilityPane`。
   */
  capabilities?: readonly CapabilityRow[];
  /**
   * **内核级插件**：运行时从 `<home>/plugins/` 装进来的那些。与能力块分开
   * （见 `KernelPluginPane`），它唯一的闸是用户的一次点头。**空表即整组不出现**。
   */
  kernelPlugins?: KernelPluginListing | undefined;
  /** 批准并加载一个内核插件。**不给即只能看不能批**——那正是"拒绝是默认"。 */
  onApproveKernelPlugin?: ((id: string, digest: string) => void) | undefined;
  /**
   * 这个工作区里**登记了哪些团队**。它是一份静态目录，与黑板无关——黑板是会话级的
   * 运行时产物，长在对话流里（`TeamBoard.tsx`）。两者此前混在这一档里，而 `teams`
   * 只参与"这一档出不出现"的判断、从没被画出来：登记了团队的用户点进去是一片空白。
   */
  teams?: readonly string[];
  /**
   * 取一份资产的正文。**不给即点不开**——没有这个能力就别让卡片装成可点。
   */
  onReadAsset?: ((kind: AssetKind, name: string) => Promise<string | undefined>) | undefined;
  onWriteAsset?: ((kind: AssetKind, name: string, body: string) => void) | undefined;
  /**
   * 取一份团章。**与 `onReadAsset` 分开**：团队不是可编辑资产（宿主没有
   * `team.write`），走同一条路就得给它配一个"保存到当前工作区"的按钮——
   * 而那个按钮点下去必然失败。
   */
  onReadTeam?: ((name: string) => Promise<string | undefined>) | undefined;
  /** 拨一个能力块。**不给即整组只读**——摆一个点了没反应的开关比不摆更糟。 */
  onSetCapabilityEnabled?: ((id: string, enabled: boolean) => void) | undefined;
  /**
   * 装一份技能：上传压缩包，或指定本机一个已有目录。
   * **不给即不摆入口**——摆了就是一个点了必然失败的按钮。
   */
  onInstallSkill?: InstallSkill | undefined;
  /**
   * 「开发插件」。**交出去的是那份技能的标识**，由调用方把它选进输入框——
   * 这一层不知道输入框在哪，也不该知道。**不给即不摆按钮。**
   */
  onDevelopPlugin?: ((skill: string) => void) | undefined;
  /** 从工作流路由进来时停在技能档——流程与专家两个页签都已撤（专家不再由用户手工挑）。 */
  defaultTab?: 'skills' | 'plugins';
}) {
  const [tab, setTab] = useState<string>(props.defaultTab ?? 'skills');
  const [query, setQuery] = useState('');
  const [installing, setInstalling] = useState(false);
  const [editing, setEditing] = useState<{ kind: AssetKind; name: string; body: string } | null>(
    null,
  );
  const openAsset = (kind: AssetKind, name: string): void => {
    void openAssetEditor(kind, name, props.onReadAsset, setEditing);
  };
  const editable = props.onReadAsset !== undefined;
  const onOpen = editable ? { onOpen: openAsset } : {};
  const teams = props.teams ?? [];
  const listed = catalogItemsOf(props.experts ?? [], props.skills ?? [], [], query);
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
            {...(props.onInstallSkill === undefined
              ? {}
              : {
                  onUploadSkill: () => {
                    setInstalling(true);
                  },
                })}
          />
        }
        items={[
          {
            key: 'skills',
            label: <span data-tab="skills">技能</span>,
            children: <SkillCatalog items={listed.skills} {...onOpen} />,
          },
          {
            key: 'plugins',
            label: (
              <span data-tab="plugins" data-audit-before-enable="true">
                插件
              </span>
            ),
            /*
             * **两组，不是一张表。** 上面是待批的内核级插件（运行时从
             * `<home>/plugins/` 发现，批一次即 `import`，**收不回来**），下面是随
             * Topos 一起编译进来的能力块（停用 = 下次运行不装，随时拨得回来）。
             * 两者同进程、同信任级，分开画的理由写在 `CapabilityPane` 的头上。
             */
            children: (
              <>
                {props.onDevelopPlugin === undefined ? null : (
                  <div className={styles.paneTools}>
                    <Button
                      type="default"
                      icon={<Wrench size={14} />}
                      data-plugin-develop="true"
                      onClick={() => {
                        props.onDevelopPlugin?.(PLUGIN_DEV_SKILL);
                      }}
                    >
                      开发插件
                    </Button>
                  </div>
                )}
                {/*
                 * **内核级插件排在最前**：它是这一页上唯一一组"点一下就获得
                 * core 全部权限"的东西，而待批的那些正是用户来这一页要处理的事。
                 */}
                <KernelPluginPane
                  plugins={props.kernelPlugins?.plugins ?? []}
                  rejected={props.kernelPlugins?.rejected ?? []}
                  {...(props.onApproveKernelPlugin === undefined
                    ? {}
                    : { onApprove: props.onApproveKernelPlugin })}
                />
                <CapabilityPane
                  capabilities={props.capabilities ?? []}
                  {...(props.onSetCapabilityEnabled === undefined
                    ? {}
                    : { onSetEnabled: props.onSetCapabilityEnabled })}
                />
              </>
            ),
          },
          /*
           * **只看这个工作区登记了什么。** 这一档是目录，判据就是目录里有没有东西。
           * 此前它还认"有没有人在跑"，于是一个没登记任何团队的会话会撑出一档
           * ——而那一档里摆的是运行时看板，与它旁边三档（技能、专家、插件）
           * 是两种东西。人在哪现在写在对话流里（`TeamBoard.tsx`）。
           */
          ...(teams.length > 0
            ? [
                {
                  key: 'teams',
                  label: <span data-tab="teams">团队</span>,
                  children: (
                    <TeamCatalog
                      teams={teams}
                      {...(props.onReadTeam === undefined ? {} : { onReadTeam: props.onReadTeam })}
                    />
                  ),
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
      {props.onInstallSkill === undefined ? null : (
        <SkillInstaller
          open={installing}
          installed={(props.skills ?? []).map((one) => one.name)}
          onInstall={props.onInstallSkill}
          onClose={() => {
            setInstalling(false);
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
