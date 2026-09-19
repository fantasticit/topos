import { Alert, Button, Input, Select, Spin } from 'antd';
import { ArrowsClockwise, Check, Cloud, ShieldCheck } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';

import type { AgentProfile, LocalAgentProvider } from '../agent-profile.js';
import { AgentBadge } from './AgentBadge.js';
import { DEFAULT_TOOLS, idOf } from './agent-form.js';
import type { CollaborationService, LocalAgentView } from './model.js';
import styles from './collaboration-pane.module.css';

function localProfileOf(item: LocalAgentView): AgentProfile {
  return {
    id: `local-${item.provider}`,
    displayName: item.displayName,
    description: `通过本机 ${item.displayName} 执行协作任务`,
    instructions: '严格按工作项要求执行，完成后报告改动、验证结果与剩余风险。',
    expert: `local-${item.provider}`,
    tools: [...DEFAULT_TOOLS],
    // 本机 Claude Code / Codex 装进来就是为了改工作区里的东西；只读的那一档留给
    // 用户在编辑里显式关掉，而不是让"派了活、对面报只读"成为缺省形态。
    writable: true,
    runtime: {
      kind: 'local-cli',
      provider: item.provider as LocalAgentProvider,
      command: item.command,
      version: item.version,
    },
  };
}

export function LocalDiscoveryView(props: {
  readonly workspaceId: string;
  readonly service: CollaborationService;
  readonly profiles: readonly AgentProfile[];
  readonly onSaved: () => void;
}) {
  const [items, setItems] = useState<readonly LocalAgentView[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const scan = async () => {
    setLoading(true);
    setError('');
    try {
      setItems(await props.service.discoverLocal(props.workspaceId));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => void scan(), [props.service, props.workspaceId]);
  const added = new Set(
    props.profiles.flatMap((profile) =>
      profile.runtime.kind === 'local-cli' ? [profile.runtime.provider] : [],
    ),
  );
  const add = async (item: LocalAgentView) => {
    setSaving(item.provider);
    setError('');
    try {
      await props.service.saveAgent(props.workspaceId, localProfileOf(item));
      props.onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving('');
    }
  };
  return (
    <section className={styles.view} data-collaboration-view="local">
      <header className={styles.pageHead}>
        <div>
          <h2>发现本机 Agent</h2>
          <p>只读取可执行文件位置和版本；接入后默认允许其在当前工作区完成开发任务。</p>
        </div>
        <Button icon={<ArrowsClockwise size={14} />} onClick={() => void scan()}>
          重新扫描
        </Button>
      </header>
      {error === '' ? null : <Alert type="error" showIcon message={error} />}
      {loading ? (
        <div className={styles.loading}>
          <Spin />
          <span>正在检查本机运行环境…</span>
        </div>
      ) : (
        <>
          <div className={styles.scanSummary}>
            <span>
              <Check size={17} />
            </span>
            <div>
              <strong>扫描完成</strong>
              <small>发现 {items.length} 个可用 Agent。</small>
            </div>
          </div>
          <h3 className={styles.subhead}>可添加 · {items.length}</h3>
          {items.map((item) => (
            <div className={styles.runtimeRow} key={`${item.provider}-${item.command}`}>
              <AgentBadge name={item.displayName} runtime="local-cli" provider={item.provider} />
              <div>
                <strong>{item.displayName}</strong>
                <span>
                  {item.command} · {item.version}
                </span>
              </div>
              <span className={styles.verified}>
                <ShieldCheck size={14} />
                已验证
              </span>
              <Button
                disabled={added.has(item.provider)}
                loading={saving === item.provider}
                onClick={() => void add(item)}
              >
                {added.has(item.provider) ? '已添加' : '创建 Agent'}
              </Button>
            </div>
          ))}
          {items.length === 0 ? (
            <div className={styles.empty}>未发现 Claude Code 或 Codex CLI</div>
          ) : null}
          <div className={styles.safetyNote}>
            <ShieldCheck size={16} />
            <strong>安全边界</strong>
            <span>
              发现过程不读取账户凭据、历史会话或项目文件。接入后的写入权限可在 Agent
              编辑页调整，小队成员权限仍需单独确认。
            </span>
          </div>
        </>
      )}
    </section>
  );
}

function checkStepDescription(done: boolean, index: number): string {
  if (done) {
    return '检查通过';
  }
  return index === 0 ? '等待测试连接' : '等待上一步完成';
}

/**
 * **接入远程 Agent：外壳是弹窗，正文是下面那张表**（`topos-agent-squad-ux` UX-05）。
 *
 * 从前这张表整块铺在「外部 Agent」那一档里，排在宿主递进来的命令行配置面后面。
 * 那一档的主线是照看已经装在这台机器上的 Agent，而接一个新的远程服务是一次性动作——
 * 铺开占了半屏，还把主线挤到了下半屏。
 *
 * **`destroyOnHidden` 是这里唯一 load-bearing 的那一格**：关掉即把正文整个卸掉，
 * 那次还在飞的 `probeRemote` 结果因此无人接收，下次打开从第一步开始（裁决与理由在
 * `design.md` D5）。少了它，rc-dialog 会把上一次的面板原样留在离场动画里——那次检查的
 * 结论连同它对应的旧地址一起留在屏幕上，而用户可能正是因为地址填错了才关掉的。
 *
 * 外壳用仓里既有的 `AppModal`，不新造一种浮层——「此刻有没有浮层开着」那本账靠它记。
 */
export function RemoteAgentDialog(props: {
  readonly open: boolean;
  readonly workspaceId: string;
  readonly service: CollaborationService;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}) {
  return (
    <AppModal
      open={props.open}
      width={760}
      footer={null}
      title="接入远程 Agent"
      destroyOnHidden
      onCancel={props.onClose}
    >
      <RemoteAgentForm
        workspaceId={props.workspaceId}
        service={props.service}
        onSaved={props.onSaved}
        onCancel={props.onClose}
      />
    </AppModal>
  );
}

function RemoteAgentForm(props: {
  readonly workspaceId: string;
  readonly service: CollaborationService;
  /** 存成功了。**关弹窗与刷新目录归调用方**，这张表只管填与验。 */
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [tokenEnv, setTokenEnv] = useState('');
  const [card, setCard] = useState<{ name: string; endpoint: string; description?: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const verify = async () => {
    if (url.trim() === '') {
      setError('请输入 Agent Card 地址。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      setCard(
        await props.service.probeRemote(
          props.workspaceId,
          url.trim(),
          tokenEnv.trim() || undefined,
        ),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (card === undefined) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const displayName = name.trim() || card.name;
      await props.service.saveAgent(props.workspaceId, {
        id: idOf(displayName),
        displayName,
        description: card.description ?? '通过远程 A2A 服务执行协作任务',
        instructions: '严格按工作项要求执行，并返回可核验的结果。',
        expert: idOf(displayName),
        tools: [],
        writable: true,
        runtime: {
          kind: 'a2a',
          agentCardUrl: url.trim(),
          ...(tokenEnv.trim() === '' ? {} : { bearerTokenEnv: tokenEnv.trim() }),
        },
      });
      props.onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className={styles.remoteForm}
      data-collaboration-view="remote"
      data-testid="remote-agent-form"
    >
      <p className={styles.remoteLead}>连接已有 A2A 服务，验证身份与能力后保存为可指派成员。</p>
      {error === '' ? null : <Alert type="error" showIcon message={error} />}
      <div className={styles.remoteGrid}>
        <div className={styles.formColumn}>
          <label>
            连接名称
            <Input
              value={name}
              placeholder="例如：质量验证服务"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label>
            协议
            <Select value="a2a" options={[{ label: 'A2A（Agent-to-Agent）', value: 'a2a' }]} />
          </label>
          <label>
            Agent Card 地址
            <Input
              value={url}
              placeholder="https://127.0.0.1:8443/.well-known/agent-card.json"
              onChange={(event) => setUrl(event.target.value)}
            />
          </label>
          <label>
            Bearer Token 环境变量
            <Input
              value={tokenEnv}
              placeholder="REMOTE_AGENT_TOKEN"
              onChange={(event) => setTokenEnv(event.target.value)}
            />
            <small>仅保存环境变量名，令牌值不会进入工作区或会话日志。</small>
          </label>
          <div className={styles.formActions}>
            <Button onClick={props.onCancel}>取消</Button>
            {card === undefined ? (
              <Button type="primary" loading={busy} onClick={() => void verify()}>
                测试连接
              </Button>
            ) : (
              <Button type="primary" loading={busy} onClick={() => void save()}>
                保存 Agent
              </Button>
            )}
          </div>
        </div>
        <aside className={styles.checkPanel}>
          <h3>连接检查</h3>
          <p>测试成功后读取服务名称、能力和执行端点；保存前仍可调整显示名称。</p>
          {['网络可达', '身份验证', '读取能力', '创建 Agent'].map((step, index) => {
            const done = card !== undefined && index < 3;
            return (
              /*
               * **四步各挂一个结构化标识**：这四步与它们的完成判据是这条路上的全部
               * 状态机，搬进弹窗时一步都不许丢。用例据这两格判，不去读那四句文案。
               */
              <div
                className={styles.checkStep}
                data-remote-check-step={index + 1}
                data-done={String(done)}
                key={step}
              >
                <span>{done ? <Check size={14} /> : index + 1}</span>
                <div>
                  <strong>{step}</strong>
                  <small>{checkStepDescription(done, index)}</small>
                </div>
              </div>
            );
          })}
          {card === undefined ? null : (
            <div className={styles.remoteCard}>
              <Cloud size={16} />
              <div>
                <strong>{card.name}</strong>
                <span>{card.endpoint}</span>
              </div>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
