import { Button, Card, Empty, Tooltip } from 'antd';
import { Puzzle } from 'lucide-react';
import { useState } from 'react';

import { toneOfName } from './agent-identity.js';
import { capabilityLabelOf, capabilityToneOf, riskToneOf } from './plugin-labels.js';
import { toolLabelOf } from './process-names.js';
import type { PluginAuditView } from './plugin-commands.js';
import type { PluginRow } from './live-state.js';
import grid from './app-panes.module.css';
import styles from './plugin-pane.module.css';

/**
 * 插件页签。**启用之前先看审计**——这是插件页签上那个 `data-audit-before-enable`
 * 标记落地的地方，不是装饰。
 *
 * 审计的全部意义在于"跑起来才知道它要什么"是不可接受的：清单是权限声明，
 * 看不到声明就点下去的启用等于没有审批这一步。因此这里的流程是
 * **点启用 → 审计 → 看到它要什么 → 确认 → 才真启用**；审计拿不到时**给不出确认入口**。
 *
 * 停用不必审计：收回权限不需要审批。
 */
export function PluginPane(props: {
  plugins: readonly PluginRow[];
  onAudit?: ((id: string) => Promise<PluginAuditView | undefined>) | undefined;
  onSetEnabled?: ((id: string, enabled: boolean) => void) | undefined;
}) {
  // 正在审批的那一个。`audit` 为 null 表示审计拿不到——那一档只能看，不能启用。
  const [pending, setPending] = useState<{ id: string; audit: PluginAuditView | null } | null>(
    null,
  );
  if (props.plugins.length === 0) {
    return <Empty data-plugin-empty="true" />;
  }
  return (
    <div className={styles.grid}>
      {props.plugins.map((plugin) => (
        <Card
          key={plugin.id}
          className={grid.card ?? ''}
          data-connector-card="true"
          data-connector-kind="plugin"
          data-plugin={plugin.id}
          data-plugin-enabled={String(plugin.enabled)}
          {...(plugin.error === undefined ? {} : { 'data-plugin-error': plugin.error })}
          {...(plugin.bundled === true ? { 'data-plugin-bundled': 'true' } : {})}
        >
          <div className={styles.card}>
            {/*
             * 卡片要说清**这是什么、它要什么、它给你什么、现在什么状态**。
             *
             * 从前这里是六行等重的文字，最该跳出来的"出网"混在一句话中间——而点那个
             * 按钮等于一次授权。标识仍然留着：那是他拿去写配置、去搜的词。
             */}
            <header className={styles.head}>
              <span className={styles.icon} data-tone={toneOfName(plugin.id)} aria-hidden="true">
                <Puzzle size={16} />
              </span>
              <span className={styles.title}>
                <span className={styles.name} data-plugin-name={plugin.name ?? plugin.id}>
                  {plugin.name ?? plugin.id}
                </span>
                {plugin.name === undefined ? null : <span className={styles.id}>{plugin.id}</span>}
              </span>
              <PluginBadge plugin={plugin} />
            </header>
            {plugin.description === undefined ? null : (
              <p className={styles.summary}>{plugin.description}</p>
            )}
            <div className={styles.facts}>
              {plugin.capabilities === undefined ? null : (
                <div
                  className={styles.fact}
                  data-plugin-capabilities={plugin.capabilities.join(',')}
                  data-plugin-risk={riskToneOf(plugin.capabilities)}
                >
                  <span className={styles.factLabel}>要什么</span>
                  <span className={styles.chips}>
                    {plugin.capabilities.map((capability) => (
                      <Tooltip key={capability} title={capability}>
                        <span className={styles.chip} data-tone={capabilityToneOf(capability)}>
                          {capabilityLabelOf(capability)}
                        </span>
                      </Tooltip>
                    ))}
                  </span>
                </div>
              )}
              {plugin.tools === undefined ? null : (
                <div className={styles.fact} data-plugin-tools={plugin.tools.join(',')}>
                  <span className={styles.factLabel}>给你</span>
                  <span className={styles.chips}>
                    {plugin.tools.map((tool) => (
                      <Tooltip key={tool} title={tool}>
                        <span className={styles.toolChip}>{toolLabelOf(tool)}</span>
                      </Tooltip>
                    ))}
                  </span>
                </div>
              )}
            </div>
            <PluginActions
              plugin={plugin}
              pending={pending?.id === plugin.id ? pending : null}
              onAudit={() => {
                void auditThen(plugin.id, props.onAudit, setPending);
              }}
              onConfirm={() => {
                setPending(null);
                props.onSetEnabled?.(plugin.id, true);
              }}
              onCancel={() => {
                setPending(null);
              }}
              onDisable={() => {
                props.onSetEnabled?.(plugin.id, false);
              }}
            />
          </div>
        </Card>
      ))}
    </div>
  );
}

/**
 * 卡片右上角那一枚。**三档各说一件事**：清单坏了（红）、已启用（绿）、随 Topos 自带（中性）。
 * 未启用的第三方插件不给徽标——"没有徽标"本身就是它的状态，加一枚"未启用"只是噪音。
 */
function PluginBadge(props: { plugin: PluginRow }) {
  if (props.plugin.error !== undefined) {
    return (
      <span className={styles.badge} data-tone="rose" data-plugin-badge="broken">
        清单坏了
      </span>
    );
  }
  if (props.plugin.enabled) {
    return (
      <span className={styles.badge} data-tone="green" data-plugin-badge="enabled">
        已启用
      </span>
    );
  }
  if (props.plugin.bundled === true) {
    return (
      <span className={styles.badge} data-tone="slate" data-plugin-badge="bundled">
        自带
      </span>
    );
  }
  return null;
}

async function auditThen(
  id: string,
  audit: ((id: string) => Promise<PluginAuditView | undefined>) | undefined,
  setPending: (value: { id: string; audit: PluginAuditView | null }) => void,
): Promise<void> {
  const result = await audit?.(id);
  setPending({ id, audit: result ?? null });
}

function PluginActions(props: {
  plugin: PluginRow;
  pending: { id: string; audit: PluginAuditView | null } | null;
  onAudit: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onDisable: () => void;
}) {
  if (props.plugin.enabled) {
    return (
      <div className={styles.actions}>
        <Button size="small" data-plugin-disable={props.plugin.id} onClick={props.onDisable}>
          停用
        </Button>
      </div>
    );
  }
  if (props.pending !== null) {
    return (
      <AuditCard
        id={props.plugin.id}
        audit={props.pending.audit}
        onConfirm={props.onConfirm}
        onCancel={props.onCancel}
      />
    );
  }
  /*
   * **清单读不出来的那一条不给启用入口**：那份声明本身就是坏的，点下去等于批了
   * 一份谁也没看过的东西。它仍然列在这里——看不见就修不动。
   */
  if (props.plugin.error !== undefined) {
    return (
      <div className={`${styles.audit ?? ''} ${styles.broken ?? ''}`} data-plugin-broken="true">
        <span className={styles.auditLine}>{props.plugin.error}</span>
      </div>
    );
  }
  return (
    <div className={styles.actions}>
      <Button
        size="small"
        type="primary"
        data-plugin-enable={props.plugin.id}
        onClick={props.onAudit}
      >
        启用
      </Button>
    </div>
  );
}

/** 审批材料：它要什么、因此会被怎么关着跑。审计拿不到时只说"读不出来"。 */
function AuditCard(props: {
  id: string;
  audit: PluginAuditView | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (props.audit === null) {
    return (
      <div
        className={`${styles.audit ?? ''} ${styles.broken ?? ''}`}
        data-plugin-audit-failed={props.id}
      >
        <span className={styles.auditLine}>清单读不出来，无法审计，因此不能启用。</span>
        <div className={styles.auditActions}>
          <Button size="small" data-plugin-audit-dismiss={props.id} onClick={props.onCancel}>
            知道了
          </Button>
        </div>
      </div>
    );
  }
  const audit = props.audit;
  return (
    <div
      className={styles.audit ?? ''}
      data-plugin-audit={props.id}
      data-audit-capabilities={audit.capabilities.join(',')}
      data-audit-mode={audit.mode}
      data-audit-network={String(audit.network)}
      data-audit-subprocess={String(audit.subprocess)}
      data-audit-ask-user={String(audit.askUser)}
    >
      <span className={styles.auditLine}>
        {audit.name} 声明要：
        {audit.capabilities.length === 0 ? '无' : audit.capabilities.join(' / ')}
        ；它会以 {audit.mode} 运行。
      </span>
      {/*
       * **这台机器上哪些声明真的拦得住**，摆在点头之前。
       *
       * 出网今天拦不住（运行时那条出网接缝只有接口没有实现），不说出来的话，
       * 用户的同意就建立在一个假前提上——那比没有声明更糟。
       */}
      {audit.enforcement === undefined ? null : (
        <span
          className={styles.auditLine}
          data-plugin-enforcement={`files:${audit.enforcement.files},network:${audit.enforcement.network}`}
        >
          本机能拦住的：文件效果
          {audit.enforcement.files === 'enforced' ? '拦得住' : '拦不住（没有可用沙箱）'}
          ；出网
          {audit.enforcement.network === 'unenforceable'
            ? '拦不住——它声明不出网也拦不住'
            : '拦得住'}
          。
        </span>
      )}
      <div className={styles.auditActions}>
        <Button size="small" data-plugin-enable-cancel={props.id} onClick={props.onCancel}>
          取消
        </Button>
        <Button
          size="small"
          type="primary"
          data-plugin-enable-confirm={props.id}
          onClick={props.onConfirm}
        >
          看过了，启用
        </Button>
      </div>
    </div>
  );
}
