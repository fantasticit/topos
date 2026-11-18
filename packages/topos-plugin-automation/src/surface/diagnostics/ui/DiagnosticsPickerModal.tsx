import { Button, Checkbox, Input } from '@topos/ui/controls.js';
import { MagnifyingGlass, X } from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';

import { cx } from '@topos/ui/shared/lib/cx.js';
import { timeTextOf } from '@topos/ui/shared/lib/moment-text.js';
import type {
  DiagnosticsSelectionView,
  DiagnosticsSessionTargetView,
  DiagnosticsTargetsView,
  DiagnosticsTaskTargetView,
} from '../model/diagnostics-view.js';
import styles from './diagnostics-picker.module.css';

/**
 * **导出之前，先挑要导什么。**
 *
 * ## 它为什么存在
 *
 * 这份包此前是无条件全导的：这台机器上每一条定时任务、连同它们的提示词正文，一次性
 * 写进一个文件。用户要发的往往只是**其中一条**出了问题的任务，而他没有任何办法只发
 * 那一条——于是要么发全部（多发了一堆与本次无关的正文），要么不发。
 *
 * ## 两组，因为它们是两种东西
 *
 * **定时任务**是配置（有名字、有启停、会按时跑）；**对话**是发生过的事。合成一张
 * 平表的话，"名字"这一列对一半的行是空的，而用户分不清自己勾的是"一条会按时跑的
 * 规则"还是"一次已经跑完的运行"。
 *
 * 这里管对话叫**对话**而不是「任务」：侧栏里那批确实叫任务，但同一屏上「定时任务」
 * 就在旁边，一个词指两样东西是错的。诊断页第四段本来就叫「对话回放」，对得上。
 *
 * ## 勾一条定时任务 = 连它每一次运行一起带走
 *
 * 那是这次改动的全部理由，所以它必须**写在屏幕上**（每行那句「n 条运行记录」旁边）——
 * 否则用户会以为自己只导了一份配置，然后在包里找不到"这次到底跑了什么"。
 *
 * ## 一条都没勾时「导出」是禁用的
 *
 * 导一份空包没有意义，而它与"导出失败"在屏幕上分不开。
 */
export function DiagnosticsPickerModal(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  /** 拉清单。**每次打开都重拉**：盘上的东西在两次打开之间会变。 */
  readonly onLoad: () => Promise<DiagnosticsTargetsView>;
  readonly onConfirm: (selection: DiagnosticsSelectionView) => void;
}) {
  const [targets, setTargets] = useState<DiagnosticsTargetsView | null>(null);
  const [error, setError] = useState('');
  const [taskIds, setTaskIds] = useState<readonly string[]>([]);
  const [sessionIds, setSessionIds] = useState<readonly string[]>([]);
  const [needle, setNeedle] = useState('');
  /*
   * 「今天是哪一天」**开一次就钉住**（与诊断页同一条）：每次重渲都读的话，跨过零点的
   * 那一刻整列时刻会集体多出或少掉一个日期前缀，而用户正盯着它。
   */
  const [today] = useState(() => Date.now());

  const { open, onLoad } = props;
  useEffect(() => {
    if (!open) {
      return;
    }
    /*
     * **每次打开都从头来过。** 上一次勾中的那几条在这一次可能已经被删掉了，而带着
     * 一批指向不存在的标识去导出，拿回来的是一份缺了东西的包，且没有一处说得出为什么。
     */
    setTargets(null);
    setError('');
    setTaskIds([]);
    setSessionIds([]);
    setNeedle('');
    let alive = true;
    void onLoad().then(
      (next) => {
        if (alive) {
          setTargets(next);
        }
      },
      (reason: unknown) => {
        // 读不出来要说出来：一片空白与"这台机器上什么都没有"在屏幕上分不开。
        if (alive) {
          setError(reason instanceof Error ? reason.message : String(reason));
        }
      },
    );
    return () => {
      // 关掉之后回来的那一份不许再往 state 里写：用户已经看不到这个弹窗了。
      alive = false;
    };
  }, [open, onLoad]);

  const shown = useMemo(() => filterOf(targets, needle), [targets, needle]);
  const picked = taskIds.length + sessionIds.length;

  // 设置弹窗与本弹窗都 portal 到 body；同为 Ant 默认 1000 时，外层会盖住内层。
  return (
    <AppModal
      open={props.open}
      onCancel={props.onClose}
      footer={
        <footer className={styles.foot}>
          <span className={styles.tally} data-diagnostics-picker-tally="">
            {picked === 0 ? '尚未选择任何内容' : `已选择 ${String(picked)} 项`}
          </span>
          <div className={styles.actions}>
            <Button size="small" data-diagnostics-picker-cancel="" onClick={props.onClose}>
              取消
            </Button>
            <Button
              size="small"
              type="primary"
              // 导一份空包没有意义，而它与一次失败在屏幕上分不开。
              disabled={picked === 0}
              data-diagnostics-picker-confirm=""
              onClick={() => {
                props.onConfirm({ taskIds, sessionIds });
              }}
            >
              导出
            </Button>
          </div>
        </footer>
      }
      closable={false}
      width={620}
      centered
      destroyOnHidden
      zIndex={1100}
    >
      <div
        className={styles.box}
        data-diagnostics-picker=""
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            props.onClose();
          }
        }}
      >
        <header className={styles.head}>
          <h3 className={styles.title}>选择要导出的内容</h3>
          <Button type="text" aria-label="关闭" icon={<X size={16} />} onClick={props.onClose} />
        </header>
        <p className={styles.notice} data-diagnostics-picker-notice="">
          导出的文件包含所选定时任务的配置与提示词、所选对话的完整内容，以及每次运行的详细过程。请在确认可以共享后再发送给他人。
        </p>
        {error === '' ? null : (
          // 诊断页存在的理由就是产出一段能贴进报障里的文字，得让人抄得走。
          <p className={styles.error} data-diagnostics-picker-error="" data-selectable role="alert">
            {/*
             * **两句之间要有一个真的分隔。** JSX 把源码里的换行加缩进整个吃掉，直接
             * 换行写会渲染成「…Failed to fetch请关闭本窗口后重试」——宿主抛的
             * `HostError` 以句号结尾时看不出来，桥接层的原生 `Error` 就露馅了。
             * 用 `<br/>` 而不是补一个空格：那半句是**下一步该做什么**，本来就该另起一行，
             * 而"中文之间夹半角空格还是全角空格"是个怎么选都别扭的问题。
             */}
            无法读取可导出的内容：{error}
            <br />
            请关闭本窗口后重试；若仍然如此，请退出并重新打开应用。
          </p>
        )}
        {/*
         * 「正在读取」只在**还没出错**时摆：一次失败之后再留着它，屏幕上会同时出现
         * 一句红字与一句"正在读取"，而用户不知道该等还是该重试。
         */}
        {targets === null && error === '' ? (
          <p className={styles.hint}>正在读取这台设备上的定时任务与对话……</p>
        ) : null}
        {targets === null ? null : (
          <>
            <Input
              size="small"
              allowClear
              value={needle}
              prefix={<MagnifyingGlass size={13} />}
              placeholder="按名称或内容筛选"
              aria-label="筛选可导出的内容"
              data-diagnostics-picker-filter=""
              onChange={(event) => {
                setNeedle(event.target.value);
              }}
            />
            {targets.unreadableWorkspaces.length === 0 ? null : (
              /*
               * **打不开的空间要点名**：用户挑不到某条对话时，"它不在这里"与"这个
               * 空间读不开"是两件完全不同的事，而后者他还有得救。
               */
              <p className={styles.rowFault} data-diagnostics-picker-unreadable="" data-selectable>
                以下工作区无法打开，其中的对话未能列出：
                {targets.unreadableWorkspaces.join('、')}。
              </p>
            )}
            <div className={styles.body}>
              <Group
                title="定时任务"
                total={shown.tasks.length}
                ids={shown.tasks.map((one) => one.taskId)}
                picked={taskIds}
                onPick={setTaskIds}
                empty={emptyTextOf(targets.tasks.length, needle, '定时任务')}
              >
                {shown.tasks.map((task) => (
                  <TaskRow
                    key={task.taskId}
                    task={task}
                    checked={taskIds.includes(task.taskId)}
                    onToggle={() => {
                      setTaskIds(toggled(taskIds, task.taskId));
                    }}
                  />
                ))}
              </Group>
              <Group
                title="对话"
                total={shown.sessions.length}
                ids={shown.sessions.map((one) => one.sessionId)}
                picked={sessionIds}
                onPick={setSessionIds}
                empty={emptyTextOf(targets.sessions.length, needle, '对话')}
              >
                {shown.sessions.map((session) => (
                  <SessionRow
                    key={session.sessionId}
                    session={session}
                    today={today}
                    taskName={nameOf(targets.tasks, session.automationTaskId)}
                    checked={sessionIds.includes(session.sessionId)}
                    onToggle={() => {
                      setSessionIds(toggled(sessionIds, session.sessionId));
                    }}
                  />
                ))}
              </Group>
            </div>
          </>
        )}
      </div>
    </AppModal>
  );
}

/**
 * 一组，连同它的**全选**。
 *
 * 全选只作用于**当前筛出来的那些**，不是全部：筛选框里打了字之后，屏幕上摆着三行而
 * 勾中了四十条，是一次用户完全无法预料的结果。
 */
function Group(props: {
  readonly title: string;
  readonly total: number;
  readonly ids: readonly string[];
  readonly picked: readonly string[];
  readonly onPick: (next: readonly string[]) => void;
  readonly empty: string;
  readonly children: React.ReactNode;
}) {
  const chosen = props.ids.filter((id) => props.picked.includes(id)).length;
  return (
    <section className={styles.group} data-diagnostics-picker-group={props.title}>
      <div className={styles.groupHead}>
        <h4 className={styles.groupTitle}>
          {props.title}（{props.total}）
        </h4>
        {props.total === 0 ? null : (
          <span data-diagnostics-picker-all="">
            <Checkbox
              checked={chosen === props.total}
              indeterminate={chosen > 0 && chosen < props.total}
              onChange={(event) => {
                /*
                 * **只加减屏幕上这些，不动被筛掉的那些。** 直接整组替换的话，用户先勾了
                 * 三条、再打字筛出别的、再点全选，先前那三条会被悄悄取消掉。
                 */
                const rest = props.picked.filter((id) => !props.ids.includes(id));
                props.onPick(event.target.checked ? [...rest, ...props.ids] : rest);
              }}
            >
              全选
            </Checkbox>
          </span>
        )}
      </div>
      {props.total === 0 ? (
        <p className={styles.empty}>{props.empty}</p>
      ) : (
        <div className={styles.rows}>{props.children}</div>
      )}
    </section>
  );
}

function TaskRow(props: {
  readonly task: DiagnosticsTaskTargetView;
  readonly checked: boolean;
  readonly onToggle: () => void;
}) {
  const { task } = props;
  return (
    <div className={styles.row} data-diagnostics-picker-task={task.taskId}>
      {/*
       * **整行可点，而且只有一层 `label`。** 自己再套一层 `<label>` 是非法 HTML
       * （`label` 不能嵌套），浏览器对那种结构的点击行为各不相同——最常见的一种是
       * 一次点击被算成两下，于是勾上又立刻取消。让 antd 自己那层 label 罩住整行内容。
       */}
      <Checkbox className={cx(styles.rowCheck)} checked={props.checked} onChange={props.onToggle}>
        <span className={styles.rowBody}>
          <span className={styles.rowTitle}>{task.name}</span>
          <span className={styles.rowMeta}>
            <span>{task.enabled ? '已启用' : '已停用'}</span>
            {/*
             * **说「条运行记录」，不说「次运行」。**
             *
             * 一次成功的触发在盘上留两条以上（派发前一条 `claimed`、落地后一条
             * `succeeded`；错过的窗口每个再加一条 `skipped`）。说成"2 次运行"时，
             * 用户勾中它、导出、打开包，里面只有 1 段对话——一句会被当场戳穿的假话。
             *
             * **「连同每次运行的完整过程」这半句必须在屏幕上**：它是这次改动的全部
             * 理由；不写的话，用户以为自己只导了一份配置。
             */}
            <span>{runCountTextOf(task.runCount)}</span>
          </span>
          {task.unreadable === '' ? null : (
            // 读不出来的那份**恰恰最该导出**，所以这句话要显眼，不是把它藏起来。
            <span className={styles.rowFault} data-selectable>
              这份配置无法读取：{task.unreadable}
              {'　'}
              它仍然可以勾选导出——这份文件正是排查它所需要的。
            </span>
          )}
        </span>
      </Checkbox>
    </div>
  );
}

function SessionRow(props: {
  readonly session: DiagnosticsSessionTargetView;
  readonly today: number;
  /** 触发它的那条定时任务**叫什么**。不是那条任务时是空串。 */
  readonly taskName: string;
  readonly checked: boolean;
  readonly onToggle: () => void;
}) {
  const { session } = props;
  const untitled = session.title === '';
  return (
    <div className={styles.row} data-diagnostics-picker-session={session.sessionId}>
      <Checkbox className={cx(styles.rowCheck)} checked={props.checked} onChange={props.onToggle}>
        <span className={styles.rowBody}>
          {/*
           * 没有标题时摆标识，**不编一个「未命名会话」**：那会让一份坏到读不出内容的
           * 日志和一条正常但还没开口的对话在清单里长得一模一样。
           */}
          <span className={styles.rowTitle} data-untitled={String(untitled)}>
            {untitled ? session.sessionId : session.title}
          </span>
          <span className={styles.rowMeta}>
            {/* 时刻缺席时整格不摆，**不退回一个 1970**。 */}
            {session.createdAt === 0 ? null : (
              <span>{timeTextOf(session.createdAt, props.today)}</span>
            )}
            <span>{session.workspaceId}</span>
            {/*
             * **摆名称，不摆标识。** `automationTaskId` 是 `task-20260823T033000-4f2a`
             * 这种机器生成的串（`automation-commands.ts` 逐字写着"它不是给用户读的
             * 名字"）。原样摆出来，用户拿着它去「定时任务」里找，看到的是「每日晨报」，
             * 对不上号。
             *
             * 名称一定拿得到：宿主只对**真有那条任务**的会话才标来处（`targets.ts`），
             * 所以这一格空串意味着"它不是触发出来的"，而不是"名字没查到"。
             */}
            {props.taskName === '' ? null : <span>由定时任务「{props.taskName}」触发</span>}
          </span>
        </span>
      </Checkbox>
    </div>
  );
}

/**
 * 触发这条对话的定时任务**叫什么**。查不到（或它不是触发出来的）时是空串。
 *
 * 宿主只对真有那条任务的会话才标来处，所以查不到在今天走不到；真走到时宁可**什么都
 * 不说**，也不把机器生成的标识摆给用户看。
 */
function nameOf(tasks: readonly DiagnosticsTaskTargetView[], automationTaskId: string): string {
  if (automationTaskId === '') {
    return '';
  }
  return tasks.find((one) => one.taskId === automationTaskId)?.name ?? '';
}

/**
 * 那一行「N 条运行记录」。
 *
 * 三档，而且**"没取到"与"一条都没有"必须分得开**：后者是事实，前者是这台机器上的
 * 一次读取失败，而它偏偏最常发生在最该被导出的那条任务上。
 */
function runCountTextOf(runCount: number | undefined): string {
  if (runCount === undefined) {
    return '运行记录数量未能读取，导出时仍会包含每次运行的完整过程';
  }
  return runCount === 0 ? '尚无运行记录' : `${String(runCount)} 条运行记录，连同每次运行的完整过程`;
}

/** 勾上或取消。**保序**：清单的顺序是宿主排的，勾选不该把它打乱。 */
function toggled(current: readonly string[], id: string): readonly string[] {
  return current.includes(id) ? current.filter((one) => one !== id) : [...current, id];
}

/**
 * 空表那句话要**分得开两种空**：这台机器上本来就没有，与筛掉了。
 * 说成同一句的话，用户会以为自己的对话不见了。
 */
function emptyTextOf(total: number, needle: string, what: string): string {
  if (total === 0) {
    // 定时任务是"创建"出来的，对话不是——同一个动词套两处，有一处必然别扭。
    return `${what}：暂无可导出的内容。`;
  }
  return `没有${what}与「${needle}」匹配。`;
}

/** 筛：任务看名字与标识，对话看首句与标识。大小写不敏感。 */
function filterOf(
  targets: DiagnosticsTargetsView | null,
  needle: string,
): {
  readonly tasks: readonly DiagnosticsTaskTargetView[];
  readonly sessions: readonly DiagnosticsSessionTargetView[];
} {
  if (targets === null) {
    return { tasks: [], sessions: [] };
  }
  const key = needle.trim().toLowerCase();
  if (key === '') {
    return targets;
  }
  const hit = (...fields: readonly string[]): boolean =>
    fields.some((one) => one.toLowerCase().includes(key));
  return {
    tasks: targets.tasks.filter((one) => hit(one.name, one.taskId)),
    sessions: targets.sessions.filter((one) => hit(one.title, one.sessionId, one.workspaceId)),
  };
}
