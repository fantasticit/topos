import { Alert, Button, Input, Select } from 'antd';
import { ArrowRight, DotsSixVertical, Plus, Trash } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';

import { AgentFace } from './AgentBadge.js';
import type { TeamDraft } from './model.js';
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

/**
 * 表上那几条示例问题各自的一行。**键不是下标**：下标当键的话，删掉第一行之后
 * React 会把第二行的 DOM 当成第一行复用，光标与输入法组合串位；这里的键在
 * 「添加一条」时发一次，此后跟着那一行走。
 */
interface PromptRow {
  readonly key: string;
  readonly text: string;
}

let promptSeq = 0;

function promptRowsOf(texts: readonly string[]): readonly PromptRow[] {
  return texts.map((text) => ({ key: `prompt-${(promptSeq += 1)}`, text }));
}

/**
 * 「试试这样问我」那一格（`topos-agent-squad-ux` UX-03）。
 *
 * **它不是标签输入**：那几句是句子——带逗号、带问号、十几二十个字。标签控件把回车
 * 当分隔符、把长句挤成一枚挤扁的 chip，而用户要的是「一条一行，看得清、删得掉」。
 * 隔壁「擅长领域」仍是标签：短词、可枚举，那一格标签是对的。
 *
 * **这里不过滤空行**：空与不空要到保存那一刻才判（`TEAM.md` 那一侧「空表与没写不是
 * 一回事」）。边打字边把空行抽走的话，用户点完「添加一条」还没来得及打字，那一行就
 * 没了。
 */
function PromptRows(props: {
  readonly rows: readonly PromptRow[];
  readonly onChange: (rows: readonly PromptRow[]) => void;
}) {
  return (
    <div className={styles.promptRows}>
      {props.rows.map((row, index) => (
        <div className={styles.promptRow} data-team-prompt-row={index + 1} key={row.key}>
          <Input
            aria-label={`第 ${index + 1} 条示例问题`}
            value={row.text}
            placeholder="写一句用户可能会问的话"
            onChange={(event) => {
              props.onChange(
                props.rows.map((one) =>
                  one.key === row.key ? { key: one.key, text: event.target.value } : one,
                ),
              );
            }}
          />
          <Button
            type="text"
            aria-label={`删除第 ${index + 1} 条示例问题`}
            icon={<Trash size={14} />}
            onClick={() => {
              props.onChange(props.rows.filter((one) => one.key !== row.key));
            }}
          />
        </div>
      ))}
      <Button
        type="dashed"
        aria-label="添加一条示例问题"
        icon={<Plus size={14} />}
        onClick={() => {
          props.onChange([...props.rows, ...promptRowsOf([''])]);
        }}
      >
        添加一条
      </Button>
    </div>
  );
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
     * **两级闸**（`topos-agent-squad-ux` D4）：先逐行 `trim` 把空行滤掉——多行输入
     * 天生会留下空行（点了「添加一条」没写、或把一条清空了没删），原样交上去，
     * 写回盘上就多出几行空的，而它们此后每一次往返都在；滤完一条不剩时**整栏缺席**
     * 而不是交一份空表，`TEAM.md` 那一侧空表与没写不是一回事。
     */
    const quickPrompts = prompts.flatMap((row) =>
      row.text.trim() === '' ? [] : [row.text.trim()],
    );
    try {
      await props.onSave({
        name: initial?.name ?? teamIdOf(displayName),
        displayName: displayName.trim(),
        description: goal.trim(),
        charter: goal.trim(),
        /*
         * **一格都没填就整栏不写**：`TEAM.md` 那一侧空表与没写不是一回事
         * （`types.ts` 上 `quickPrompts` 的注释）。交一份空表上去，写回盘上就多出
         * 几行空的，而它们此后每一次往返都在。
         */
        ...(blurb.trim() === '' ? {} : { displayDescription: blurb.trim() }),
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

  return (
    <section
      className={`${styles.view} ${styles.builderView}`}
      data-collaboration-view="team-builder"
    >
      <header className={styles.pageHead}>
        <div>
          <button className={styles.backButton} type="button" onClick={props.onClose}>
            ‹ Agent 小队
          </button>
          <h2>{initial === undefined ? '组建 Agent 小队' : '编辑 Agent 小队'}</h2>
          <p>选择协调者和执行成员。具体依赖仍由每次任务的调度计划决定。</p>
        </div>
        <div className={styles.actions}>
          <Button onClick={props.onClose}>取消</Button>
          <Button type="primary" loading={saving} onClick={() => void save()}>
            {initial === undefined ? '创建小队' : '保存更改'}
          </Button>
        </div>
      </header>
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
          <label>
            名称
            <Input value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
          </label>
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
          <h3 className={styles.teamInfoSection}>目录展示</h3>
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
  );
}
