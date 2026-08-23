import { Button, Card, Space, Switch, Tabs } from 'antd';
import { ArrowLeft, CalendarClock, RefreshCw, TriangleAlert } from 'lucide-react';
import { useState } from 'react';

import { AutomationEditor } from './AutomationEditor.js';
import {
  approvedModeLabelOf,
  emptyAutomation,
  nextRunTextOf,
  runStatusLabelOf,
  triggerTextOf,
  type AutomationEditing,
  type AutomationPort,
  type AutomationRunStatus,
  type AutomationRunView,
  type AutomationService,
  type AutomationTaskView,
} from './automation-view.js';
import type { LaunchpadAsset } from './app-state.js';
import type { ListedModel, ListedWorkspace } from './live-state.js';
import type { SummonCard } from './summon-catalog.js';
import { timeTextOf } from './moment-text.js';
import styles from './automation-pane.module.css';

/**
 * 「定时任务」这一屏：**任务列表 · 运行记录**，两个页签，一个不多。
 *
 * ## 这一屏这一轮唯一不能出错的事
 *
 * **不许假装任务会跑。** `topos-automation` 的 §1/§2（daemon 与宿主生命周期改造）还没做，
 * 今天没有任何东西会到点执行；一个存得进去、却永远不响的定时任务，是这一轮最容易造出
 * 的谎言。因此顶部那一格（`AutomationServiceNotice`）的判据是**宿主报的那一档**
 * （`automation.*` 每一条回执都带着 `scheduler.state`），而缺省是「说不上来」而不是
 * 「在跑」——把不知道缺省成在跑，界面就会在什么都不知道时画出一屏"任务会按时执行"。
 *
 * ## 这一屏上没有的两样东西
 *
 * - **没有模板区。** 参考实现那一排"每日新闻""睡前故事"全是具体领域内容，撞本仓那条
 *   有多份用例守着的领域无关铁律。模板做成可被贡献的资产是后续的事，**运行时自带零个**。
 * - **没有连接器那一栏。** 本仓没有这个概念，后端零命中。
 *
 * ## 两个入口都常驻，但**建不出来时它是停用的**
 *
 * 「新建定时任务」与「刷新」都画在屏幕上、并在没有对应能力时置灰并说明原因，而不是
 * 整个不摆。这一条与本仓多数地方的「不给即不摆入口」相反，理由是这两处都被**别的文字
 * 指着**：空态那句话与读取失败那句话都以「点击『刷新』重试」「新建一条」收尾，而
 * `rules/user-facing-copy.md` 明写指路必须指到界面上真实存在的位置。按钮不在，那两句话
 * 就成了指向虚空的指路。置灰的按钮不是"点了必然失败"，它当场说得出为什么点不了。
 */
/**
 * 编辑页要的那几样**与宿主无关**的东西：四份清单，加上两个"去别的页面"的出口。
 *
 * 它不跟着 `AutomationPort` 走，因为那一份说的是"这一屏能对宿主做什么"，而这四份
 * 清单各有各的取数路径、且早就在骨架手里了——在这里再取一次就是第二份真相。
 *
 * **不给即这一屏画不出编辑页**（那时它退回列表）：与其摆一个点了没反应的编辑页，
 * 不如老老实实只摆列表。
 */
export interface AutomationEditorContext {
  readonly workspaces: readonly ListedWorkspace[];
  readonly models: readonly ListedModel[];
  readonly skills: readonly LaunchpadAsset[];
  readonly summons: readonly SummonCard[];
  readonly onConfigureModel: () => void;
  readonly onManageSkills: () => void;
}

export function AutomationPane(props: {
  readonly automation?: AutomationPort | undefined;
  readonly editor?: AutomationEditorContext | undefined;
}) {
  // **不给也画得出来**：那时是一屏「说不上来」，与没连上宿主时看到的完全一样。
  const port: AutomationPort = props.automation ?? emptyAutomation();
  const { editing } = port;
  if (editing !== undefined && props.editor !== undefined) {
    return (
      <section data-view="automation" className={styles.pane}>
        {/* **编辑期间这一格照旧摆着**：它说的是"这些任务今天不会执行"，而那正是
            用户此刻最需要知道、也最容易被一屏漂亮的表单盖过去的事。 */}
        <AutomationServiceNotice service={port.service} />
        <AutomationActionFailure message={port.actionError ?? ''} />
        <AutomationEditorScreen editing={editing} context={props.editor} />
      </section>
    );
  }
  return (
    <section data-view="automation" className={styles.pane} style={{ marginTop: -12 }}>
      <AutomationServiceNotice service={port.service} />
      <AutomationActionFailure message={port.actionError ?? ''} />
      <Tabs
        defaultActiveKey="automation-tasks"
        tabBarExtraContent={
          <Button
            size="small"
            data-automation-refresh="true"
            disabled={port.onRefresh === undefined}
            title={
              port.onRefresh === undefined
                ? '尚未连接到后台服务，暂时无法重新读取。'
                : '重新读取定时任务与运行记录'
            }
            icon={<RefreshCw size={13} />}
            onClick={() => {
              port.onRefresh?.();
            }}
          >
            刷新
          </Button>
        }
        items={[
          {
            key: 'automation-tasks',
            label: <span data-tab="automation-tasks">任务列表</span>,
            children: <AutomationTaskList port={port} />,
          },
          {
            key: 'automation-runs',
            label: <span data-tab="automation-runs">运行记录</span>,
            children: <AutomationRunList port={port} />,
          },
        ]}
      />
    </section>
  );
}

/**
 * 这条路由的正文该不该出现。
 *
 * **判据留在这个文件里**，不留在 `App.tsx` 的那一长串三元里：那个文件贴着 500 行硬顶
 * （它自己的注释上就写着这件事），每加一条路由往那串三元里塞四行，正是它最终撞顶的
 * 方式之一。这里同时也是"这条路由属于谁"的落点。
 */
export function AutomationRoute(props: {
  readonly route: string;
  readonly automation?: AutomationPort | undefined;
  readonly editor?: AutomationEditorContext | undefined;
}) {
  if (props.route !== 'automation') {
    return null;
  }
  return (
    <AutomationPane
      {...(props.automation === undefined ? {} : { automation: props.automation })}
      {...(props.editor === undefined ? {} : { editor: props.editor })}
    />
  );
}

/**
 * 新建 / 编辑那一屏。
 *
 * **编辑页本身一个字都没改**（它是自足的受控组件）：这里只负责把它摆上来、把
 * 值与回调接上、并在它上方说两句只有这一层说得出的话——上一次保存成没成，以及
 * 回列表的路。
 *
 * **`onCancel` 刻意不接。** 出口只留顶上这一个：编辑页那颗写着「取消」的钮与这里
 * 写着「返回」的钮做的是同一件事，摆两个的后果是用户要先判断它们哪个更"安全"。
 */
function AutomationEditorScreen(props: {
  readonly editing: AutomationEditing;
  readonly context: AutomationEditorContext;
}) {
  const { editing, context } = props;
  return (
    <div data-automation-editor-screen={editing.existing ? 'edit' : 'new'}>
      <div>
        <Button
          type="text"
          size="small"
          data-automation-back="true"
          icon={<ArrowLeft size={14} />}
          onClick={editing.onClose}
        >
          返回定时任务列表
        </Button>
      </div>
      {/*
       * **这句话只说配置记下来了。** 今天没有任何东西会到点执行这些任务，一句
       * 「已保存，将于每天 09:00 运行」是本轮最容易造出的谎言；会不会执行由上方
       * 那一格（`AutomationServiceNotice`）负责说，这里不另说一套。
       */}
      {editing.saved ? (
        <p className={styles.noticeDetail} data-automation-saved="true" role="status">
          配置已保存。您可以继续修改这条定时任务，或返回列表查看全部定时任务。
        </p>
      ) : null}
      <AutomationEditor
        value={editing.draft}
        workspaces={context.workspaces}
        models={context.models}
        skills={context.skills}
        summons={context.summons}
        onChange={editing.onChange}
        onSubmit={editing.onSubmit}
        onConfigureModel={context.onConfigureModel}
        onManageSkills={context.onManageSkills}
      />
    </div>
  );
}

/**
 * 「您刚才那一下没成」。
 *
 * **与 `AutomationFailure` 是两回事**：那一段说的是"这一页读不出来"，因此它一出现
 * 列表就整个让位；这一段旁边的东西全是真的——把一次保存失败画成"读不出来"，
 * 用户会以为自己的任务全没了。
 */
function AutomationActionFailure(props: { readonly message: string }) {
  if (props.message === '') {
    return null;
  }
  return (
    <div className={styles.failure} data-automation-action-error="true" role="alert">
      <p className={styles.failureHead}>{props.message}</p>
      <p className={styles.failureNext}>
        请按上述说明修正后重试；若问题仍在，请点击「刷新」重新读取定时任务列表。
      </p>
    </div>
  );
}

/**
 * **宿主一个字都没说时**，才轮到界面自己说这一句。三段式：没确认成 / 因此说不准 /
 * 点「刷新」重读。指的是这一屏右上角那颗常驻按钮，不是一个不存在的位置。
 */
const SERVICE_UNKNOWN =
  '尚未确认本机是否有可以执行定时任务的后台服务，因此这些任务是否会按时执行当前无法确认。请点击「刷新」重新读取。';

/**
 * **后台服务在不在。**
 *
 * 四档里只有 `running` 不出声——常态占一格只会让真正要紧的那几档淹在里面。
 *
 * ## 这一格的措辞由宿主给，界面不另写一份
 *
 * `scheduler.detail` 是宿主写的、**可以直接摆给用户看的一句话**，而且每一档各有各的
 * 一句（"当前版本没有"与"装了但停了"是两条不同的下一步，只有宿主分得清是哪一档）。
 * 界面再写一份的后果是同一件事在两个地方说两种话，而分叉的那一刻没有任何一处会报错。
 *
 * **界面负责的是呈现**：摆在哪、什么调子、跟不跟一个警示记号。措辞不归这里。
 * 唯一一处例外是宿主一个字都没给（`unknown`：没问到、或报了一档我们不认识的），
 * 那时屏幕上不能是一片空白——空白等于默认它在跑。
 */
function AutomationServiceNotice(props: { readonly service: AutomationService }) {
  const { service } = props;
  if (service.state === 'running') {
    return null;
  }
  return (
    <div className={styles.notice} data-automation-service={service.state} role="status">
      <span className={styles.noticeIcon} data-tone="amber" aria-hidden="true">
        <TriangleAlert size={15} />
      </span>
      <p className={styles.noticeDetail} data-automation-service-detail="true">
        {service.detail === '' ? SERVICE_UNKNOWN : service.detail}
      </p>
    </div>
  );
}

/**
 * 读不出来是**一种处境**，不是一片空白。
 *
 * 把一次失败画成「尚未创建任何定时任务」，等于告诉用户"您什么都没有"——而他可能有
 * 二十条，只是这一次没读到。两者的下一步毫不相干，因此这一段与空态互斥。
 */
function AutomationFailure(props: { readonly error: string }) {
  return (
    <div className={styles.failure} data-automation-error="true" role="alert">
      <p className={styles.failureHead}>无法读取定时任务：{props.error}</p>
      <p className={styles.failureNext}>请确认后台服务已启动，然后点击「刷新」重新读取。</p>
    </div>
  );
}

function AutomationTaskList(props: { readonly port: AutomationPort }) {
  const { port } = props;
  if (port.error !== '') {
    return <AutomationFailure error={port.error} />;
  }
  if (port.tasks.length === 0) {
    return <AutomationEmptyTasks {...(port.onNew === undefined ? {} : { onNew: port.onNew })} />;
  }
  return (
    <>
      {/*
       * **列表上也要有新建入口。** 空态那颗随着第一条任务的出现就没了；只留空态
       * 那一个的话，用户建完第一条之后再也找不到第二条的入口。
       */}
      <div>
        <NewAutomationButton {...(port.onNew === undefined ? {} : { onNew: port.onNew })} />
      </div>
      <div className={styles.grid}>
        {port.tasks.map((task) => (
          <AutomationTaskCard key={task.taskId} task={task} port={port} />
        ))}
      </div>
    </>
  );
}

/**
 * 「新建定时任务」这颗钮。**建不出来时它置灰、且当场说得出为什么**，不是整个不摆
 * ——空态那句话与列表都指着它，指到一个不存在的位置比指错更糟。
 */
function NewAutomationButton(props: { readonly onNew?: (() => void) | undefined }) {
  return (
    <Button
      type="primary"
      data-automation-new="true"
      disabled={props.onNew === undefined}
      title={
        props.onNew === undefined
          ? '尚未连接到后台服务，暂时无法新建定时任务。'
          : '新建一条定时任务'
      }
      onClick={() => {
        props.onNew?.();
      }}
    >
      新建定时任务
    </Button>
  );
}

/**
 * 空态：**一句说清下一步的话 + 新建入口**。
 *
 * 不摆我们自己编的领域卡片——那是别家产品的做法，且每一张都是具体领域内容。
 */
function AutomationEmptyTasks(props: { readonly onNew?: (() => void) | undefined }) {
  return (
    <div className={styles.empty} data-automation-empty="tasks">
      <span className={styles.emptyIcon} data-tone="slate" aria-hidden="true">
        <CalendarClock size={22} />
      </span>
      <p className={styles.emptyText}>
        尚未创建任何定时任务。新建一条定时任务，指定它的运行时间与要执行的提示词。
      </p>
      <NewAutomationButton {...(props.onNew === undefined ? {} : { onNew: props.onNew })} />
    </div>
  );
}

function AutomationTaskCard(props: {
  readonly task: AutomationTaskView;
  readonly port: AutomationPort;
}) {
  const { task } = props;
  return (
    <Card
      className={styles.card ?? ''}
      data-automation-task={task.taskId}
      data-automation-enabled={String(task.enabled)}
      data-automation-next={task.nextRun.state}
    >
      <header className={styles.cardHead}>
        <span className={styles.cardIcon} data-tone="indigo" aria-hidden="true">
          <CalendarClock size={16} />
        </span>
        <span className={styles.cardTitle}>
          <span className={styles.cardName}>{task.name}</span>
          <span className={styles.cardId}>{task.taskId}</span>
        </span>
        <span className={styles.badge} data-tone={task.enabled ? 'green' : 'slate'}>
          {task.enabled ? '已启用' : '已停用'}
        </span>
        <AutomationTaskToggle task={task} port={props.port} />
      </header>
      <dl className={styles.facts}>
        <AutomationFact label="运行时间" value={triggerTextOf(task.trigger, task.timeZone)} />
        <AutomationFact label="下一次" value={nextRunTextOf(task.nextRun, task.timeZone)} />
        <AutomationFact label="时区" value={task.timeZone === '' ? '未指定' : task.timeZone} />
        {/* **没绑工作区不是缺陷**，是任务自己的形态；那一行因此整条不出现。 */}
        {task.workspaceId === undefined ? null : (
          <AutomationFact label="工作区" value={task.workspaceId} />
        )}
        <AutomationFact label="执行权限" value={approvedModeLabelOf(task.approvedMode)} />
      </dl>
      <AutomationTaskActions taskId={task.taskId} port={props.port} />
    </Card>
  );
}

/**
 * 卡片上那个开关：**在列表上直接启用 / 停用，不必进编辑页。**
 *
 * 「先把这一条停一阵」与「改这条任务的配置」不是同一件事，为它走一趟编辑页，用户每次
 * 都要从一屏可改的字段中间穿过去，而那一趟里任何一次手滑都会跟着落盘。
 *
 * ## 它没有本地状态，也不许有
 *
 * `checked` 直接读这一条此刻的样子。本地先拨过去再等宿主的做法（乐观更新）在这里是
 * 错的：这一下要走 `automation.read` → 改一格 → `automation.save` 一整趟，失败时开关
 * 得弹回来，而用户看到的是一次没人解释的闪动。列表这一份始终是盘上那一份的投影。
 *
 * ## 停用之后"下一次"那一格归宿主说
 *
 * 卡片上那一行读的是 `task.nextRun`（宿主已经有 `disabled` 这一档），界面不照着这个
 * 开关另算一份——两处分叉的那一刻没有任何一处会报错，而屏幕上会出现一条"已停用、
 * 下一次 09:00"的任务。
 */
/** 没连上宿主时那一句，与这一屏其余入口同一条规矩：置灰，且当场说得出为什么。 */
const TOGGLE_BLOCKED = '尚未连接到后台服务，暂时无法启用或停用。';

/** 悬停那一句说的是**点下去会发生什么**，不是这一条此刻是什么——后者由旁边那一格说。 */
const toggleTitleOf = (enabled: boolean): string =>
  enabled ? '停用这条定时任务' : '启用这条定时任务';

function AutomationTaskToggle(props: {
  readonly task: AutomationTaskView;
  readonly port: AutomationPort;
}) {
  const { task, port } = props;
  return (
    <Switch
      size="small"
      data-automation-toggle={task.taskId}
      aria-label={`启用「${task.name}」`}
      checked={task.enabled}
      disabled={port.onSetEnabled === undefined}
      title={port.onSetEnabled === undefined ? TOGGLE_BLOCKED : toggleTitleOf(task.enabled)}
      onChange={(next: boolean) => {
        port.onSetEnabled?.(task.taskId, next);
      }}
    />
  );
}

/**
 * 一条任务上的两个动作。
 *
 * **删除必须先问一句。** 它不可撤销，而这两颗钮在卡片上是挨着的——一次误点就是一条
 * 配置没了。问那一句摆在卡片里而不是弹一个对话框：用户此刻看着的正是要删的那一条，
 * 把它盖住反而让他得凭记忆确认。
 */
function AutomationTaskActions(props: { readonly taskId: string; readonly port: AutomationPort }) {
  const { taskId, port } = props;
  const [confirming, setConfirming] = useState(false);
  if (confirming) {
    return (
      <div data-automation-delete-confirm-box={taskId}>
        <p className={styles.factValue}>
          删除后无法恢复：这条定时任务的配置将被移除，它已有的运行记录会保留。
        </p>
        <Space size="small">
          <Button
            danger
            size="small"
            data-automation-delete-confirm={taskId}
            onClick={() => {
              setConfirming(false);
              port.onDelete?.(taskId);
            }}
          >
            删除
          </Button>
          <Button
            size="small"
            data-automation-delete-keep={taskId}
            onClick={() => {
              setConfirming(false);
            }}
          >
            取消
          </Button>
        </Space>
      </div>
    );
  }
  return (
    <Space size="small">
      <Button
        size="small"
        data-automation-edit={taskId}
        disabled={port.onEdit === undefined}
        title={
          port.onEdit === undefined ? '尚未连接到后台服务，暂时无法编辑。' : '编辑这条定时任务'
        }
        onClick={() => {
          port.onEdit?.(taskId);
        }}
      >
        编辑
      </Button>
      <Button
        size="small"
        data-automation-delete={taskId}
        disabled={port.onDelete === undefined}
        title={
          port.onDelete === undefined ? '尚未连接到后台服务，暂时无法删除。' : '删除这条定时任务'
        }
        onClick={() => {
          setConfirming(true);
        }}
      >
        删除
      </Button>
    </Space>
  );
}

function AutomationFact(props: { readonly label: string; readonly value: string }) {
  return (
    <div className={styles.fact}>
      <dt className={styles.factLabel}>{props.label}</dt>
      <dd className={styles.factValue}>{props.value}</dd>
    </div>
  );
}

/** 四种结局在屏幕上各有各的档位；**「已跳过」不是失败**，因此不走警示那一档。 */
const RUN_TONES: Record<AutomationRunStatus, string> = {
  claimed: 'blue',
  succeeded: 'green',
  failed: 'rose',
  skipped: 'amber',
};

function AutomationRunList(props: { readonly port: AutomationPort }) {
  const { port } = props;
  /*
   * **「今天」读一次钉住**，不在每一行里各读一次钟：`timeTextOf` 用它判要不要补日期，
   * 每渲染一次读一次的话，跨零点那一刻同一屏里会有两种写法。
   */
  const [today] = useState(() => Date.now());
  if (port.error !== '') {
    return <AutomationFailure error={port.error} />;
  }
  if (port.runs.length === 0) {
    return (
      <div className={styles.empty} data-automation-empty="runs">
        <p className={styles.emptyText}>
          尚无运行记录。定时任务每次触发都会在此留下一条记录，包括因后台服务未运行而跳过的那些。
        </p>
      </div>
    );
  }
  return (
    <div className={styles.runs}>
      {port.runs.map((run) => (
        <AutomationRunRow key={`${run.taskId}:${run.windowKey}`} run={run} today={today} />
      ))}
    </div>
  );
}

function AutomationRunRow(props: { readonly run: AutomationRunView; readonly today: number }) {
  const { run } = props;
  return (
    <article
      className={styles.run}
      data-automation-run={run.windowKey}
      data-automation-run-task={run.taskId}
      data-automation-run-status={run.status}
    >
      <span className={styles.runAt}>{timeTextOf(run.at, props.today)}</span>
      <span className={styles.runName}>{run.taskName}</span>
      <span className={styles.badge} data-tone={RUN_TONES[run.status]}>
        {runStatusLabelOf(run.status)}
      </span>
      {/* 宿主写的那一句（「后台服务当时未运行，本次触发已跳过。」）原样摆出来。 */}
      {run.detail === undefined ? null : <span className={styles.runDetail}>{run.detail}</span>}
    </article>
  );
}
