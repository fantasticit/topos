import { Alert, Button, Input, Select } from 'antd';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import { ArrowRight, DotsSixVertical, Plus, Trash } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';

import { AgentFace } from './AgentBadge.js';
import {
  AvatarField,
  CatalogSectionHead,
  PromptRows,
  promptRowsOf,
  promptTextsOf,
  type PromptRow,
} from './AvatarField.js';
import type { AvatarUpload, TeamDraft } from './model.js';
import type { LocalAgentProvider } from '../agent-profile.js';
import { StateSwitch } from './StateSwitch.js';
import styles from './collaboration-pane.module.css';

export interface AgentChoice {
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly runtime?: string | undefined;
  readonly provider?: LocalAgentProvider | undefined;
  readonly canCoordinate: boolean;
}

function teamIdOf(name: string): string {
  const ascii = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  if (ascii !== '') {
    return ascii;
  }
  let hash = 0;
  for (const char of name) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) | 0;
  }
  return `team-${Math.abs(hash).toString(36)}`;
}

function MemberRoleControl(props: {
  readonly agent: AgentChoice;
  readonly leader: string;
  readonly onLeader: (id: string) => void;
}) {
  if (props.agent.id === props.leader) {
    return <span className={styles.roleLabel}>协调者</span>;
  }
  if (!props.agent.canCoordinate) {
    return <span className={styles.roleLabel}>执行成员</span>;
  }
  return (
    <Select
      aria-label={`${props.agent.name} 的角色`}
      value="member"
      options={[
        { label: '协调者', value: 'leader' },
        { label: '执行成员', value: 'member' },
      ]}
      onChange={(role) => {
        if (role === 'leader') {
          props.onLeader(props.agent.id);
        }
      }}
    />
  );
}

export function TeamBuilder(props: {
  readonly agents: readonly AgentChoice[];
  readonly initial?: TeamDraft | undefined;
  readonly workspaceName: string;
  /**
   * 把一张头像交给宿主，回的是要写进这份配置的那条相对路径（`avatar.<ext>`）。
   *
   * **可选，而且不给就不摆那两条链接**（`rules/ux-design-principles.md` §5.4）：
   * 摆一个点了没反应的入口比不摆更糟。这是一次明确的降级，不是错误。
   */
  readonly uploadAvatar?: ((name: string, file: AvatarUpload) => Promise<string>) | undefined;
  readonly onClose: () => void;
  readonly onSave: (draft: TeamDraft) => Promise<void>;
}) {
  const initial = props.initial;
  const coordinators = props.agents.filter((agent) => agent.canCoordinate);
  const initialLeader = initial?.leader ?? coordinators[0]?.id ?? '';
  const [displayName, setDisplayName] = useState(initial?.displayName ?? '');
  const [goal, setGoal] = useState(initial?.charter ?? initial?.description ?? '');
  /*
   * **展示面那三格**（`topos-agent-ia` 第 5 步）。它们决定这个小队在目录卡片与召唤
   * 选择器里怎么被读到，与「协作目标」是两件事：那一格是团章（共享真相，成员照它干活），
   * 这三格是给要不要带上它的人读的。
   */
  const [blurb, setBlurb] = useState(initial?.displayDescription ?? '');
  const [avatar, setAvatar] = useState(initial?.avatar);
  const [pendingAvatar, setPendingAvatar] = useState<AvatarUpload>();
  const [tags, setTags] = useState<readonly string[]>(initial?.tags ?? []);
  const [prompts, setPrompts] = useState<readonly PromptRow[]>(() =>
    promptRowsOf(initial?.quickPrompts ?? []),
  );
  const [leader, setLeader] = useState(initialLeader);
  const [selected, setSelected] = useState<readonly string[]>([
    ...new Set([
      ...(initialLeader === '' ? [] : [initialLeader]),
      ...(initial?.members.map((member) => member.expert) ?? []),
    ]),
  ]);
  const [writable, setWritable] = useState(
    initial !== undefined &&
      initial.members.length > 0 &&
      initial.members.every((member) => member.writable === true),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const selectedAgents = useMemo(
    () => selected.flatMap((id) => props.agents.filter((agent) => agent.id === id)),
    [props.agents, selected],
  );
  const available = props.agents.filter((agent) => !selected.includes(agent.id));

  const remove = (id: string) => {
    if (id !== leader) {
      setSelected((current) => current.filter((item) => item !== id));
    }
  };
  const chooseLeader = (id: string) => {
    setLeader(id);
    setSelected((current) => (current.includes(id) ? current : [id, ...current]));
  };
  const save = async () => {
    if (displayName.trim() === '' || goal.trim() === '' || leader === '') {
      setError('请填写小队名称与协作目标，并选择主协调 Agent。');
      return;
    }
    setSaving(true);
    setError('');
    /*
     * **两级闸**（`topos-agent-squad-ux` D4）：先逐行 `trim` 把空行滤掉
     * （`promptTextsOf`），滤完一条不剩时**整栏缺席**而不是交一份空表——
     * `TEAM.md` 那一侧空表与没写不是一回事。
     */
    const quickPrompts = promptTextsOf(prompts);
    try {
      const name = initial?.name ?? teamIdOf(displayName);
      const savedAvatar =
        pendingAvatar === undefined ? avatar : await props.uploadAvatar?.(name, pendingAvatar);
      await props.onSave({
        name,
        displayName: displayName.trim(),
        description: goal.trim(),
        charter: goal.trim(),
        /*
         * **一格都没填就整栏不写**：`TEAM.md` 那一侧空表与没写不是一回事
         * （`types.ts` 上 `quickPrompts` 的注释）。交一份空表上去，写回盘上就多出
         * 几行空的，而它们此后每一次往返都在。
         */
        ...(blurb.trim() === '' ? {} : { displayDescription: blurb.trim() }),
        ...(savedAvatar === undefined ? {} : { avatar: savedAvatar }),
        ...(tags.length === 0 ? {} : { tags: [...tags] }),
        ...(quickPrompts.length === 0 ? {} : { quickPrompts }),
        leader,
        members: selectedAgents
          .filter((agent) => agent.id !== leader)
          .map((agent) => ({ name: agent.name, expert: agent.id, writable })),
      });
      props.onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };

  /**
   * 这张头像归哪支小队。**编辑时钉在原来的队名上**，不跟着改名走——跟着走的后果是
   * 同一支队在工作区里留下两个目录，而旧的那个没有任何一处说得出它是谁的。
   */
  const teamName = initial?.name ?? (displayName.trim() === '' ? undefined : teamIdOf(displayName));
  const upload = props.uploadAvatar;
  const nameField = (
    <label>
      名称
      <Input value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
    </label>
  );
  return (
    /*
     * **外壳是弹窗，不再整页铺开**（`topos-agent-modal-builders` D3），
     * 与自定义 Agent 那张表逐字同一个理由：表单一铺开，页签整条消失，
     * 用户失去“我在智能体页的哪一档”这个唯一的坐标。
     *
     * **那一排「‹ Agent 小队」的回路随之撑不住**：弹窗本来就拿不走身后那一屏，
     * 而关掉它的路已经有两条（底部的取消、右上角那一枚）。第三条只是噪音。
     */
    <AppModal
      open
      width={980}
      title={
        <div className={styles.builderTitle}>
          <h2>{initial === undefined ? '组建 Agent 小队' : '编辑 Agent 小队'}</h2>
          <p>选择协调者和执行成员。具体依赖仍由每次任务的调度计划决定。</p>
        </div>
      }
      footer={
        <div className={styles.actions}>
          <Button onClick={props.onClose}>取消</Button>
          <Button type="primary" loading={saving} onClick={() => void save()}>
            {initial === undefined ? '创建小队' : '保存更改'}
          </Button>
        </div>
      }
      onCancel={props.onClose}
    >
      <section
        className={`${styles.view} ${styles.builderView}`}
        data-collaboration-view="team-builder"
      >
        {error === '' ? null : <Alert type="error" showIcon message={error} />}
        {/*
         * **并写两个类**（`topos-agent-runtime` D6）：一枚是两张表单共用的那一档版式，
         * 一枚是这张表自己的列与行。不用 `composes`——它在用例环境里不被解析，
         * 「两张表单版式各写一套」这件事就没人守得住。
         */}
        <div className={`${styles.builderGrid} ${styles.teamBuilderGrid}`} data-builder-grid="team">
          {/*
           * **两块而不是一长条**（`topos-agent-squad-ux` UX-03）：上半是这支小队是什么、
           * 在哪儿干活、能不能写文件；下半那三格决定它在目录卡片与召唤选择器里怎么被读到
           * （`SummonCard.displayDescription` / `tags` / `quickPrompts`）。七格连着排下来时，
           * 「协作目标」与「能力介绍」看上去是同一件事问了两遍。
           */}
          <div className={styles.teamInfo}>
            <h3>基本信息</h3>
            {/*
             * **头像与名称并排**（`topos-agent-identity` D6），与自定义 Agent 那张表
             * 同一形态。接不上上传口时只剩名称那一格——见 `uploadAvatar` 上那段。
             */}
            {upload === undefined ? (
              nameField
            ) : (
              <AvatarField
                name={displayName}
                identity={teamName}
                /* 小队那一侧头像表按小队名索引，与目录卡同一个键。 */
                {...(initial?.name === undefined ? {} : { lookup: initial.name })}
                avatar={avatar}
                onUpload={upload}
                {...(initial === undefined ? { onPendingChange: setPendingAvatar } : {})}
                onChange={setAvatar}
              >
                {nameField}
              </AvatarField>
            )}
            <label>
              协作目标
              <Input.TextArea
                rows={4}
                value={goal}
                onChange={(event) => setGoal(event.target.value)}
              />
            </label>
            <label>
              默认工作区
              <Input value={props.workspaceName} disabled />
            </label>
            <div className={styles.switchRow}>
              <div>
                <strong>允许执行成员修改文件</strong>
                <span>每次调度都会在工作项留下记录</span>
              </div>
              <StateSwitch label="允许执行成员修改文件" checked={writable} onChange={setWritable} />
            </div>
            <CatalogSectionHead />
            <label>
              能力介绍
              <Input.TextArea
                rows={3}
                value={blurb}
                onChange={(event) => setBlurb(event.target.value)}
              />
            </label>
            {/*
             * **两格都是自由标签**：没有一张写死的候选表——一张写死的表在第 15 个
             * 领域出现时不会报错，只会让用户把它归进一个不对的档
             * （`summon-catalog.ts` 上同一条）。输入后回车即成一枚。
             */}
            <label>
              擅长领域
              <Select
                mode="tags"
                aria-label="擅长领域"
                value={[...tags]}
                onChange={setTags}
                open={false}
                suffixIcon={null}
              />
            </label>
            <div className={styles.promptField}>
              <span>试试这样问我</span>
              <PromptRows rows={prompts} onChange={setPrompts} />
            </div>
          </div>
          <div className={styles.memberEditor}>
            <div className={styles.sectionTitle}>
              <div>
                <h3>小队成员 · {selectedAgents.length}</h3>
                <p>协调者始终负责理解用户输入、拆解任务与汇总结论。</p>
              </div>
            </div>
            <div className={styles.memberRows}>
              {selectedAgents.map((agent) => (
                <div className={styles.memberRow} key={agent.id}>
                  <DotsSixVertical size={15} aria-hidden="true" />
                  <AgentFace
                    id={agent.id}
                    name={agent.name}
                    runtime={agent.runtime}
                    provider={agent.provider}
                  />
                  <div>
                    <strong>{agent.name}</strong>
                    <span>{agent.description ?? '按工作项参与协作'}</span>
                  </div>
                  <MemberRoleControl agent={agent} leader={leader} onLeader={chooseLeader} />
                  <Button
                    type="text"
                    aria-label={`移除 ${agent.name}`}
                    icon={<Trash size={14} />}
                    disabled={agent.id === leader}
                    onClick={() => remove(agent.id)}
                  />
                </div>
              ))}
            </div>
            <div className={styles.flowHint}>
              <span>用户</span>
              <ArrowRight size={14} />
              <span>主协调 Agent</span>
              <ArrowRight size={14} />
              <span>按任务选择成员</span>
            </div>
          </div>
          <aside className={styles.availableAgents}>
            <h3>可添加的 Agent</h3>
            <div
              className={styles.availableRows}
              role="region"
              aria-label="可添加的 Agent 列表"
              tabIndex={0}
            >
              {available.map((agent) => (
                <div className={styles.availableRow} key={agent.id}>
                  <AgentFace
                    id={agent.id}
                    name={agent.name}
                    runtime={agent.runtime}
                    provider={agent.provider}
                  />
                  <div>
                    <strong>{agent.name}</strong>
                    <span>{agent.runtime === 'a2a' ? '远程' : '本机或内置'} · 可用</span>
                  </div>
                  <Button
                    type="text"
                    aria-label={`添加 ${agent.name}`}
                    icon={<Plus size={15} />}
                    onClick={() => setSelected((current) => [...current, agent.id])}
                  />
                </div>
              ))}
              {available.length === 0 ? (
                <p className={styles.muted}>所有 Agent 已加入小队。</p>
              ) : null}
            </div>
          </aside>
        </div>
      </section>
    </AppModal>
  );
}
