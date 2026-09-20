import { Alert, Button, Input, Select, Tag } from 'antd';
import { Check, Cloud } from '@phosphor-icons/react';
import { useState } from 'react';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';

import type { AgentProfile, LocalAgentProvider } from '../agent-profile.js';
import { AgentFace } from './AgentBadge.js';
import { idOf } from './agent-form.js';
import type { CollaborationService } from './model.js';
import styles from './collaboration-pane.module.css';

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

/**
 * 一位自建 Agent 的**脸**，详情弹窗头上那一枚（48px 的槽）。
 *
 * **按专家名去目录那张表里取那张图，没有就落回既有的退化**（D5）：`AgentAvatar` 取不到
 * 字节时画兜底图形，本机命令行那几家再退一档到自己的品牌标志。**目录卡与这里都不摆
 * 「未设头像」那种标记**——那是给缺省态摆标记（`rules/ux-design-principles.md`），
 * 而"这一位没有头像"这件事用户不需要被告知：他看到的那一枚本身就是答案。
 *
 * 引用**不从外面递进来**：自建那一路的头像相对的是工作区而不是包根，合成规则只住在
 * `summon-catalog.ts` 一处。这里认的是那张表的键——一个专家名，与转录、名单那几处同一个。
 *
 * **品牌标志那一支不垫语义色底**（与 `AgentBadge` 同一条）：标志自带颜色，再垫一层
 * 就是两层色抢同一处，所以 `data-face="brand"` 时底换成中性灰。
 */
function AgentDetailFace(props: {
  readonly id: string;
  readonly name: string;
  readonly runtime: string;
  readonly provider?: LocalAgentProvider | undefined;
}) {
  /*
   * **走 `AgentFace`，不在这里再判一次。** 这里原本是那套三档判定
   * （自设头像 → 品牌标志 → 名字首字）的**第三份独立实现**，结果是目录行退到字母、
   * 弹窗头退到通用图标——同一位 Agent 在相隔一次点击的两屏上两张脸，
   * 而当时的用例拦不住它（守的那条只测了设过头像的情形）。
   * 这一格只换尺寸与槽位，判定一个字不重复（`topos-agent-identity` D8）。
   */
  return (
    <AgentFace
      id={props.id}
      name={props.name}
      runtime={props.runtime}
      className={styles.detailFace}
      size={22}
      {...(props.provider === undefined ? {} : { provider: props.provider })}
    />
  );
}

/**
 * **一位自建 Agent 的详情**（`topos-agent-identity` UX-02）：头像与名称并排、一枚运行
 * 环境徽标，下面「能力介绍」「擅长领域」「试试这样问我」三节。
 *
 * ## 空的那一节整节不画
 *
 * 三格身份数据都是可选的（D1），而空着的一节在屏幕上不是"信息少一点"，是**一个
 * 看起来坏掉的区块**——一个标题下面什么都没有，用户读不出那是"没填"还是"没读出来"。
 * 这与召唤目录那张卡是同一条闸。
 *
 * ## 「试试这样问我」在这里**不是按钮**
 *
 * 召唤目录那一份点下去会新建任务并把这句话带进去，而这一档是 Agent 管理页——
 * 它手里没有那条路。摆一排点了没反应的钮比不摆更糟，所以这里只是样例，按纯文本摆。
 * 哪天这一档真接上了召唤，连同那条通栏一起补。
 */
export function AgentDetailDialog(props: {
  readonly profile: AgentProfile;
  /** 运行环境那一句，由目录那一侧算好递进来——两处不会各算一遍然后漂走。 */
  readonly runtimeLabel: string;
  readonly onClose: () => void;
}) {
  const { profile } = props;
  const tags = profile.tags ?? [];
  const prompts = profile.quickPrompts ?? [];
  return (
    <AppModal open centered width={640} footer={null} title={null} onCancel={props.onClose}>
      <div className={styles.agentDetail} data-agent-detail={profile.id}>
        <div className={styles.detailHead}>
          <AgentDetailFace
            id={profile.expert}
            name={profile.displayName}
            runtime={profile.runtime.kind}
            {...(profile.runtime.kind === 'local-cli'
              ? { provider: profile.runtime.provider }
              : {})}
          />
          <span className={styles.detailCopy}>
            <span className={styles.detailName}>
              {profile.displayName}
              <Tag
                className={styles.originTag ?? ''}
                data-agent-detail-runtime={profile.runtime.kind}
              >
                {props.runtimeLabel}
              </Tag>
            </span>
            <span className={styles.detailFrom}>本工作区自建</span>
          </span>
        </div>
        {profile.description.trim() === '' ? null : (
          <section className={styles.detailSection} data-agent-detail-section="blurb">
            <span className={styles.detailLabel}>能力介绍</span>
            <p data-agent-blurb="true">{profile.description}</p>
          </section>
        )}
        {tags.length === 0 ? null : (
          <section className={styles.detailSection} data-agent-detail-section="tags">
            <span className={styles.detailLabel}>擅长领域</span>
            <div className={styles.agentTags}>
              {tags.map((tag) => (
                <span key={tag} className={styles.agentTag} data-agent-tag="true">
                  {tag}
                </span>
              ))}
            </div>
          </section>
        )}
        {prompts.length === 0 ? null : (
          <section className={styles.detailSection} data-agent-detail-section="prompts">
            <span className={styles.detailLabel}>试试这样问我</span>
            <div className={styles.promptList}>
              {prompts.map((prompt) => (
                <span key={prompt} className={styles.promptItem} data-agent-prompt="true">
                  {prompt}
                </span>
              ))}
            </div>
          </section>
        )}
      </div>
    </AppModal>
  );
}
