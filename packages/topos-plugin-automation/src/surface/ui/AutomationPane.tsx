import { type ConnectorPort } from '@topos/ui/features/connectors/model/index.js';
/* eslint-disable max-lines -- 列表、抽屉与运行记录共享同一自动化视图状态。 */
import { Button, Card, Input, Select, Space, Switch, Tabs, Tooltip } from 'antd';
import {
  ArrowsClockwise,
  ChatCircle,
  ClockCountdown,
  ClockCounterClockwise,
  Info,
  MagnifyingGlass,
  Plus,
  Play,
  Warning,
} from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { AppDrawer, AppModal } from '@topos/ui/shared/ui/AppOverlay.js';

import { AUTOMATION_APPROVED_MODE_FIELD, type AutomationDraft } from '../model/automation-draft.js';
import {
  approvedModeLabelOf,
  emptyAutomation,
  nextRunTextOf,
  runStatusLabelOf,
  triggerTextOf,
  type AutomationEditing,
  type AutomationRunStatus,
  type AutomationRunView,
  type AutomationService,
  type AutomationTaskView,
} from '../model/automation-view.js';
import { AutomationEditor } from './AutomationEditor.js';
import { AutomationFact, AutomationMissedNote } from './AutomationFacts.js';
/*
 * **端口那个类型从 `use-automation.ts` 引，不从 `automation-view.ts` 引。**
 * 那边那一份说的是"这一屏画得出什么"；这一块被停用与否是能力块表上的事实，跟宿主的
 * `automation.*` 一个字都不相干，因此宽出来的那一格挂在 hook 那一侧。
 */
import type { SummonCard } from '@topos/ui/features/skill-catalog/model/index.js';
import { type LaunchpadAsset } from '@topos/ui/features/skill-catalog/model/index.js';
import { type ListedModel } from '@topos/ui/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@topos/ui/platform/host/contracts/workspace-listings.js';
import { KEEP_AWAKE_DETAIL, KEEP_AWAKE_TITLE } from '@topos/ui/shared/lib/keep-awake-copy.js';
import { timeTextOf } from '@topos/ui/shared/lib/moment-text.js';
import type { AutomationPort } from '../application/use-automation.js';
import styles from './automation-pane.module.css';
import {
  AUTOMATION_TEMPLATE_CATEGORIES,
  AUTOMATION_TEMPLATES,
  type AutomationTemplateCategory,
} from '../model/automation-templates.js';

/**
 * 「定时任务」这一屏：**任务列表 · 模板 · 运行记录**。
 *
 * ## 这一屏唯一不能出错的事
 *
 * **不许假装任务会跑。** 调度主循环今天已经落地（宿主 `automation/loop.ts`，由 `main.ts`
 * 的 `startScheduleLoop` 拉起），因此"存得进去、却永远不响"这个前提已经不成立；
 * 但**此刻会不会跑**仍取决于后台服务在不在——它没起来时任务照样一条都不执行。
 * 因此顶部那一格（`AutomationServiceNotice`）的判据是**宿主报的那一档**
 * （`automation.*` 每一条回执都带着 `scheduler.state`），而缺省是「说不上来」而不是
 * 「在跑」——把不知道缺省成在跑，界面就会在什么都不知道时画出一屏"任务会按时执行"。
 *
 * ## 模板只负责起稿
 *
 * 模板覆盖常用、金融、生活与学习办公场景，点击后只进入现有编辑链路，不会直接保存
 * 或启用。这样模板提供的是可审阅的起点，不是一次隐含授权。
 *
 * ## 创建入口常驻，但**建不出来时它是停用的**
 *
 * 「手动添加」「对话创建」与「刷新」都画在屏幕上、并在没有对应能力时置灰，而不是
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
  readonly connectors?: ConnectorPort | undefined;
  readonly workspaces: readonly ListedWorkspace[];
  readonly models: readonly ListedModel[];
  readonly skills: readonly LaunchpadAsset[];
  readonly summons: readonly SummonCard[];
  readonly onConfigureModel: () => void;
  readonly onManageSkills: () => void;
  readonly onChatCreate?: (() => void) | undefined;
}

/**
 * 「允许锁屏运行」这一格。**与设置 → 通用 → 后台运行里那一行是同一个偏好**，
 * 文案共用一份（`@topos/ui` 的 `keep-awake-copy.ts`）。
 *
 * 它摆在这一屏，是因为这一屏是它唯一真正要紧的地方：定时任务在计划时刻到点时执行，
 * 而设备睡着了就没有那一刻——用户在别处读到这条设置时想不到它与这些任务有关系。
 *
 * **不给写入口即只读**：那时开关拨不动，但「现在是开是关」仍然说得出来。
 */
export interface AutomationKeepAwake {
  readonly enabled: boolean;
  readonly onChange?: ((enabled: boolean) => Promise<void>) | undefined;
}

export function AutomationPane(props: {
  readonly automation?: AutomationPort | undefined;
  readonly editor?: AutomationEditorContext | undefined;
  readonly keepAwake?: AutomationKeepAwake | undefined;
}) {
  // **不给也画得出来**：那时是一屏「说不上来」，与没连上宿主时看到的完全一样。
  const port: AutomationPort = props.automation ?? emptyAutomation();
  const { editing } = port;
  /*
   * 卡片上那一格工作区要按名字显示，而这份清单本来就在编辑页那一份上下文里
   * （`automationEditorContextOf` 从骨架的 props 装的）。**不给即退回标识**：
   * 那时至少还是一条线索，而编一个名字出来不是。
   */
  const workspaces = props.editor?.workspaces ?? [];
  /*
   * **编辑那张表是一层浮窗，不是另一屏**（用户拍板）。
   *
   * 它此前把整个 `AutomationPane` 换掉：进编辑 = 列表消失。代价有两处，都不是审美问题。
   * 其一，**用户丢掉了上下文**——他多半是照着列表里某一条在改另一条（同一个时段是不是
   * 已经有任务了、上一条的提示词是怎么写的），而那份参照在按下「新建」的一瞬间没了。
   * 其二，**退出这件事变得含糊**：一屏换一屏之后，界面上没有任何一处还在说"你刚才在
   * 哪儿"，于是页脚那颗「取消」要同时承担"放弃这次编辑"与"回到列表"两件事。
   *
   * 浮窗把这两件事一起解掉：底下那张列表还在（看得见、但按不动），关掉浮窗就是回去。
   * **编辑页自己一个字都没改**——它本来就自带标题栏与页脚，是一张长得就像对话框的表。
   */
  const editingModal =
    editing === undefined || props.editor === undefined ? null : (
      <AppModal
        open
        /* 标题、关闭钮与页脚全归编辑页自己，弹窗只出一个壳，否则屏幕上会有两套。 */
        title={null}
        footer={null}
        closable={false}
        width={1180}
        className={styles.editorModal ?? ''}
        /* 遮罩与 Esc 都不关：这张表里有用户已经打进去的字，一次误触不该让它消失。 */
        maskClosable={false}
        keyboard={false}
        onCancel={editing.onClose}
        destroyOnHidden
      >
        <AutomationEditorScreen
          editing={editing}
          context={props.editor}
          actionError={port.actionError ?? ''}
        />
      </AppModal>
    );
  return (
    <section data-view="automation" className={styles.pane} style={{ marginTop: -12 }}>
      <AutomationCapabilityNotice disabled={port.capabilityDisabled === true} />
      <AutomationServiceNotice service={port.service} />
      {/*
       * **编辑期间这一条不在这里出。** 保存的成败要与保存钮在同一屏上，而那颗钮在
       * 浮窗的页脚里（`EditorFooter` 收着同一个 `actionError`）；两处都画，用户会看到
       * 同一件事说两遍，其中一遍还在他按不到的那一层底下。
       */}
      <AutomationActionFailure message={editing === undefined ? (port.actionError ?? '') : ''} />
      {editingModal}
      <Tabs
        className={styles.tabs ?? ''}
        defaultActiveKey="automation-tasks"
        tabBarExtraContent={
          <Space size={8}>
            <NewAutomationButton {...(port.onNew === undefined ? {} : { onNew: port.onNew })} />
            <Button
              type="primary"
              size="small"
              icon={<ChatCircle size={14} />}
              data-automation-chat-create="true"
              disabled={props.editor?.onChatCreate === undefined}
              onClick={() => props.editor?.onChatCreate?.()}
            >
              对话创建
            </Button>
            <Button
              size="small"
              data-automation-refresh="true"
              disabled={port.onRefresh === undefined}
              title={
                port.onRefresh === undefined
                  ? '尚未连接到后台服务，暂时无法重新读取。'
                  : '重新读取定时任务与运行记录'
              }
              icon={<ArrowsClockwise size={13} />}
              onClick={() => {
                port.onRefresh?.();
              }}
            >
              刷新
            </Button>
          </Space>
        }
        items={[
          {
            key: 'automation-tasks',
            label: <span data-tab="automation-tasks">我的任务</span>,
            /*
             * **正文收进一个单列栈**（`rules/ux-design-principles.md` 五之二）：
             * 这一档从前是一个片段，段与段之间那一跳由各段自己的 margin 决定。
             */
            children: (
              <div className={styles.tabBody ?? ''} data-tab-body="automation-tasks">
                <AutomationKeepAwakeRow keepAwake={props.keepAwake} />
                <AutomationTaskList port={port} workspaces={workspaces} />
              </div>
            ),
          },
          {
            key: 'automation-templates',
            label: <span data-tab="automation-templates">任务模板</span>,
            children: (
              <div className={styles.tabBody ?? ''} data-tab-body="automation-templates">
                <AutomationTemplateGallery onUse={port.onNew} />
              </div>
            ),
          },
          {
            key: 'automation-runs',
            label: <span data-tab="automation-runs">运行记录</span>,
            children: (
              <div className={styles.tabBody ?? ''} data-tab-body="automation-runs">
                <AutomationRunList port={port} />
              </div>
            ),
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
  readonly keepAwake?: AutomationKeepAwake | undefined;
}) {
  if (props.route !== 'automation') {
    return null;
  }
  return (
    <AutomationPane
      {...(props.automation === undefined ? {} : { automation: props.automation })}
      {...(props.editor === undefined ? {} : { editor: props.editor })}
      {...(props.keepAwake === undefined ? {} : { keepAwake: props.keepAwake })}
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
  /** 上一次保存没成的理由（原样来自宿主）。空串即没有。 */
  readonly actionError: string;
}) {
  const { editing, context } = props;
  return (
    <div data-automation-editor-screen={editing.existing ? 'edit' : 'new'}>
      {/*
       * **成败两句话都交给编辑页的页脚**，它们在那里紧挨着保存钮。这一层只负责把
       * "上一次那下成没成"这两个事实递进去——判断它们的人在 `useAutomation` 里，
       * 而**画在哪**是编辑页自己的事。
       */}
      <AutomationEditor
        value={editing.draft}
        existing={editing.existing}
        onCancel={editing.onClose}
        workspaces={context.workspaces}
        connectors={context.connectors}
        models={context.models}
        skills={context.skills}
        summons={context.summons}
        saved={editing.saved}
        error={props.actionError}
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
 * 「定时任务」这一块**被停用了**。
 *
 * ## 为什么这一格必须有，而且必须在最上面
 *
 * 停用之后调度循环当拍就不再交付（`loop.ts` 每一拍读一次开关），于是这一屏上每一条
 * 「下一次 09:00」全部变成假话——**而没有任何一处会报错**。一屏排得整整齐齐、每一行
 * 都写着下次什么时候跑的列表，是本轮最容易造出的谎言。
 *
 * ## 它是一句说明，不是一次失败
 *
 * 这一页读得出来，任务也都还在（能力块登记那一格明写：关掉之后那一页照常列得出已建的
 * 任务，只是不再有新的触发被交付）。因此它跟 `AutomationFailure` 是两种东西：那一段
 * 出现时列表整个让位，这一段出现时列表照旧。`role="status"` 而不是 `alert`，同一个理由。
 *
 * ## 措辞三段式（`rules/user-facing-copy.md`）
 *
 * 发生了什么 → 为什么 → 下一步，且**下一步指到界面上真有的那个位置**：顶层导航那一格
 * 与它下面的页签同名（都叫「插件」），缩写成「插件 → 能力」会让人在页签栏里找一个
 * 不存在的「能力」页签，因此两级各说一遍。
 *
 * 「停用期间错过的不会补跑」这一句不是补充说明，是这一段里信息量最大的一条：用户会
 * 默认"关一阵子再打开，落下的会补上"，而事实相反（游标在内存里，重新启用后每条任务
 * 最多跑一次）。不写这一句，他在重新启用之后才发现，而那时已经晚了。
 */
function AutomationCapabilityNotice(props: { readonly disabled: boolean }) {
  if (!props.disabled) {
    return null;
  }
  return (
    <div className={styles.notice} data-automation-capability="disabled" role="status">
      <span className={styles.noticeIcon} data-tone="amber" aria-hidden="true">
        <Warning size={15} />
      </span>
      <p className={styles.noticeDetail}>
        「定时任务」当前已停用，下面这些任务都不会被执行。停用期间不会产生任何触发，
        重新启用后也不会补上这段时间内错过的触发。若需要它们继续按时执行，请打开「插件」页的「插件」页签，在「能力」一组中启用「定时任务」。
      </p>
    </div>
  );
}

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
/**
 * 我的任务页顶上那一条。
 *
 * 一句话说清这一屏做什么，底下是那个会改变"任务到底跑不跑得成"的开关。它与顶上
 * `AutomationServiceNotice` 不重复：那一格说的是**后台服务此刻在不在**（一件事实），
 * 这一格说的是**设备睡着时还要不要撑住**（一个选择）。
 *
 * **拿不到这一格就整条不摆。** 命令行与还没接上宿主的装配都落在那一档；摆一条说着
 * "可以阻止休眠"、而实际上什么都改不了的提示，是承诺一件做不到的事。
 */
function AutomationKeepAwakeRow(props: { readonly keepAwake?: AutomationKeepAwake | undefined }) {
  const [saving, setSaving] = useState(false);
  const keepAwake = props.keepAwake;
  if (keepAwake === undefined) {
    return null;
  }
  return (
    <div className={styles.awake} data-automation-keep-awake-row="true">
      <p className={styles.awakeLead}>按计划自动运行任务，每一次的结果都记在「运行记录」里。</p>
      <div className={styles.awakeBand} data-tone="blue">
        <span className={styles.awakeIcon} aria-hidden="true">
          <Info size={15} />
        </span>
        <p className={styles.awakeDetail}>
          <strong>{KEEP_AWAKE_TITLE}</strong>
          <span>{KEEP_AWAKE_DETAIL}</span>
        </p>
        <Switch
          checked={keepAwake.enabled}
          loading={saving}
          disabled={keepAwake.onChange === undefined}
          data-automation-keep-awake="true"
          aria-label={KEEP_AWAKE_TITLE}
          title={
            keepAwake.onChange === undefined
              ? '尚未连接到后台服务，暂时无法修改这一项。'
              : KEEP_AWAKE_DETAIL
          }
          onChange={(enabled) => {
            const write = keepAwake.onChange;
            if (write === undefined) {
              return;
            }
            setSaving(true);
            void write(enabled).finally(() => setSaving(false));
          }}
        />
      </div>
    </div>
  );
}

function AutomationServiceNotice(props: { readonly service: AutomationService }) {
  const { service } = props;
  if (service.state === 'running') {
    return null;
  }
  return (
    <div className={styles.notice} data-automation-service={service.state} role="status">
      <span className={styles.noticeIcon} data-tone="amber" aria-hidden="true">
        <Warning size={15} />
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

function AutomationTaskList(props: {
  readonly port: AutomationPort;
  readonly workspaces: readonly ListedWorkspace[];
}) {
  const { port } = props;
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);
  const needle = query.trim().toLocaleLowerCase();
  const visible = port.tasks.filter((task) => {
    const matchesQuery = needle === '' || task.name.toLocaleLowerCase().includes(needle);
    const matchesStatus = status === 'all' || (status === 'enabled' ? task.enabled : !task.enabled);
    return matchesQuery && matchesStatus;
  });
  const detailTask = port.tasks.find((task) => task.taskId === detailTaskId);
  if (port.error !== '') {
    return <AutomationFailure error={port.error} />;
  }
  if (port.tasks.length === 0) {
    return <AutomationEmptyTasks onUse={port.onNew} />;
  }
  return (
    <>
      <div className={styles.listToolbar}>
        <div className={styles.listFilters}>
          <Input
            allowClear
            prefix={<MagnifyingGlass size={14} />}
            placeholder="搜索定时任务"
            aria-label="搜索定时任务"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <Select
            aria-label="筛选启用状态"
            value={status}
            options={[
              { value: 'all', label: '全部状态' },
              { value: 'enabled', label: '已启用' },
              { value: 'disabled', label: '已停用' },
            ]}
            onChange={setStatus}
          />
        </div>
      </div>
      {visible.length === 0 ? (
        <div className={styles.filteredEmpty}>没有符合当前条件的定时任务。</div>
      ) : (
        <div className={styles.grid} aria-label="定时任务列表">
          {visible.map((task) => (
            <AutomationTaskCard
              key={task.taskId}
              task={task}
              port={port}
              workspaces={props.workspaces}
              recentRun={latestRunOf(port.runs, task.taskId)}
              onOpenDetails={() => setDetailTaskId(task.taskId)}
            />
          ))}
        </div>
      )}
      <AutomationTaskDrawer
        task={detailTask}
        runs={detailTask === undefined ? [] : runsOf(port.runs, detailTask.taskId)}
        port={port}
        workspaces={props.workspaces}
        onClose={() => setDetailTaskId(null)}
      />
    </>
  );
}

/** 手动创建入口常驻；服务不可用时保留位置并明确置灰。 */
function NewAutomationButton(props: {
  readonly onNew?: ((seed?: Partial<AutomationDraft>) => void) | undefined;
}) {
  return (
    <Button
      size="small"
      icon={<Plus size={14} />}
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
      手动添加
    </Button>
  );
}

/** 空态给出三份领域无关的快捷草稿，仍由用户在编辑器中确认后保存。 */
function AutomationEmptyTasks(props: {
  readonly onUse?: ((seed?: Partial<AutomationDraft>) => void) | undefined;
}) {
  return (
    <div className={styles.empty} data-automation-empty="tasks">
      <span className={styles.emptyIcon} data-tone="slate" aria-hidden="true">
        <ClockCountdown size={22} />
      </span>
      <p className={styles.emptyText}>通过对话快速创建自动化，也可以从常用模板开始。</p>
      <Space wrap size={8}>
        {AUTOMATION_TEMPLATES.slice(0, 3).map((template) => (
          <Button
            key={template.id}
            size="small"
            data-automation-template-quick={template.id}
            disabled={props.onUse === undefined}
            onClick={() => props.onUse?.(template.draft)}
          >
            {template.name}
          </Button>
        ))}
      </Space>
    </div>
  );
}

function AutomationTemplateGallery(props: {
  readonly onUse?: ((seed?: Partial<AutomationDraft>) => void) | undefined;
}) {
  const [category, setCategory] = useState<AutomationTemplateCategory>('热门推荐');
  const templates = AUTOMATION_TEMPLATES.filter((template) => template.category === category);
  return (
    <div className={styles.templateGallery} data-automation-templates="true">
      <div className={styles.templateCategories} role="tablist" aria-label="模板分类">
        {AUTOMATION_TEMPLATE_CATEGORIES.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={item === category}
            className={styles.templateCategory}
            data-automation-template-category={item}
            onClick={() => setCategory(item)}
          >
            {item}
          </button>
        ))}
      </div>
      <div className={styles.templateGrid}>
        {templates.map((template) => (
          <button
            key={template.id}
            type="button"
            className={styles.templateCard}
            data-automation-template={template.id}
            disabled={props.onUse === undefined}
            onClick={() => props.onUse?.(template.draft)}
          >
            <span className={styles.templateIcon} aria-hidden="true">
              <ClockCountdown size={18} />
            </span>
            <span>
              <strong>{template.name}</strong>
              <small>{template.description}</small>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * 一条任务的卡片。
 *
 * ## 卡片上不摆内部标识
 *
 * 任务标识（`task-20260824T000419-397d`）从前就印在名称下面。它是**文件名**，不是给人
 * 读的名字——`automation-commands.ts` 的 `newAutomationTaskId` 上逐字写着这一条。
 * 用户读的是他自己填的名称；那一串留在卡片的 `title` 上，出事时人还查得到它，但它不再
 * 占用屏幕上一整行去说一件用户不问的事。
 *
 * 工作区同理：卡片上从前印的是 `w` 这样一个标识，而编辑页那个下拉是**按名字选的**。
 * 这里拿同一份清单反查名字，**查不到才退回标识**——那时它至少还是一条线索，
 * 而一个假的名字不是。
 */
function AutomationTaskCard(props: {
  readonly task: AutomationTaskView;
  readonly port: AutomationPort;
  readonly workspaces: readonly ListedWorkspace[];
  readonly recentRun: AutomationRunView | undefined;
  readonly onOpenDetails: () => void;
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
          <ClockCountdown size={16} />
        </span>
        <Tooltip title={task.name} placement="topLeft" mouseEnterDelay={0.35}>
          <span
            className={styles.cardTitle}
            aria-label={task.name}
            title={`任务标识：${task.taskId}`}
          >
            <span className={styles.cardName}>{task.name}</span>
          </span>
        </Tooltip>
        <span className={styles.badge} data-tone={task.enabled ? 'green' : 'slate'}>
          {task.enabled ? '已启用' : '已停用'}
        </span>
        <AutomationTaskToggle task={task} port={props.port} />
      </header>
      {/*
       * **摆在事实那几行之前。** 它是这张卡片上唯一一条"已经发生、且不会被补上"的
       * 消息，而下面那几行说的是这条任务长什么样——把坏消息压在六行常态之后，
       * 等于让用户自己去发现它。
       */}
      <AutomationMissedNote task={task} />
      <dl className={styles.facts}>
        <AutomationFact label="运行时间" value={triggerTextOf(task.trigger, task.timeZone)} />
        <AutomationFact label="下一次" value={nextRunTextOf(task.nextRun, task.timeZone)} />
        <AutomationFact label="时区" value={task.timeZone === '' ? '未指定' : task.timeZone} />
        {/* **没绑工作区不是缺陷**，是任务自己的形态；那一行因此整条不出现。 */}
        {task.workspaceId === undefined ? null : (
          <AutomationFact
            label="工作区"
            value={workspaceNameOf(props.workspaces, task.workspaceId)}
          />
        )}
        <AutomationFact
          label={AUTOMATION_APPROVED_MODE_FIELD}
          value={approvedModeLabelOf(task.approvedMode)}
        />
        <AutomationFact
          label="最近运行"
          value={
            props.recentRun === undefined
              ? '暂无记录'
              : `${runStatusLabelOf(props.recentRun.status)} · ${timeTextOf(props.recentRun.at, Date.now())}`
          }
        />
      </dl>
      <div className={styles.cardActions}>
        <Button
          type="text"
          size="small"
          icon={<ClockCounterClockwise size={14} />}
          data-automation-details={task.taskId}
          onClick={props.onOpenDetails}
        >
          详情与记录
        </Button>
        <AutomationRunButton task={task} port={props.port} />
        <AutomationTaskActions taskId={task.taskId} port={props.port} />
      </div>
    </Card>
  );
}

function runBlockedReason(task: AutomationTaskView, port: AutomationPort): string | undefined {
  if (!task.enabled) {
    return '请先启用这条任务。';
  }
  if (port.capabilityDisabled) {
    return '定时任务功能已停用，请先在插件页启用。';
  }
  if (port.service.state !== 'running') {
    return '后台服务当前不可用，暂时无法运行。';
  }
  return port.onRunNow === undefined ? '尚未连接到后台服务，暂时无法运行。' : undefined;
}

function AutomationRunButton(props: {
  readonly task: AutomationTaskView;
  readonly port: AutomationPort;
}) {
  const { task, port } = props;
  const blocked = runBlockedReason(task, port);
  return (
    <Button
      size="small"
      icon={<Play size={13} />}
      data-automation-run={task.taskId}
      disabled={blocked !== undefined || port.runningTaskId !== undefined}
      loading={port.runningTaskId === task.taskId}
      title={blocked ?? '立即执行这条定时任务'}
      onClick={() => port.onRunNow?.(task.taskId)}
    >
      {port.runningTaskId === task.taskId ? '正在提交' : '立即运行'}
    </Button>
  );
}

function AutomationTaskDrawer(props: {
  readonly task: AutomationTaskView | undefined;
  readonly runs: readonly AutomationRunView[];
  readonly port: AutomationPort;
  readonly workspaces: readonly ListedWorkspace[];
  readonly onClose: () => void;
}) {
  const [today] = useState(() => Date.now());
  useEffect(() => {
    if (props.task === undefined) {
      return undefined;
    }
    const root = document.documentElement;
    root.dataset.windowControlsOccluded = 'automation-details';
    return () => {
      if (root.dataset.windowControlsOccluded === 'automation-details') {
        delete root.dataset.windowControlsOccluded;
      }
    };
  }, [props.task]);
  return (
    <AppDrawer
      width={500}
      open={props.task !== undefined}
      title="定时任务详情"
      onClose={props.onClose}
    >
      {props.task === undefined ? null : (
        <div className={styles.drawerBody}>
          <header className={styles.drawerHead}>
            <span className={styles.cardIcon} data-tone="indigo" aria-hidden="true">
              <ClockCountdown size={16} />
            </span>
            <div className={styles.drawerTitle}>
              <strong>{props.task.name}</strong>
              <span>{triggerTextOf(props.task.trigger, props.task.timeZone)}</span>
            </div>
            <span className={styles.badge} data-tone={props.task.enabled ? 'green' : 'slate'}>
              {props.task.enabled ? '已启用' : '已停用'}
            </span>
            <AutomationTaskToggle task={props.task} port={props.port} />
          </header>
          {/* 详情不该比卡片知道得少：同一块，同一份判据，只是间距归容器出。 */}
          <AutomationMissedNote task={props.task} flush />
          <dl className={styles.drawerFacts}>
            <AutomationFact
              label="下一次"
              value={nextRunTextOf(props.task.nextRun, props.task.timeZone)}
            />
            <AutomationFact
              label="时区"
              value={props.task.timeZone === '' ? '未指定' : props.task.timeZone}
            />
            <AutomationFact
              label="工作区"
              value={
                props.task.workspaceId === undefined
                  ? '未绑定'
                  : workspaceNameOf(props.workspaces, props.task.workspaceId)
              }
            />
            <AutomationFact
              label={AUTOMATION_APPROVED_MODE_FIELD}
              value={approvedModeLabelOf(props.task.approvedMode)}
            />
          </dl>
          <div className={styles.drawerActions}>
            <AutomationTaskActions taskId={props.task.taskId} port={props.port} />
          </div>
          <section className={styles.drawerRuns}>
            <div className={styles.drawerSectionHead}>
              <strong>运行记录</strong>
              <span>{props.runs.length} 条</span>
            </div>
            {props.runs.length === 0 ? (
              <p className={styles.drawerEmpty}>这条任务尚无运行记录。</p>
            ) : (
              props.runs.map((run) => (
                <AutomationRunRow key={`${run.taskId}:${run.windowKey}`} run={run} today={today} />
              ))
            )}
          </section>
        </div>
      )}
    </AppDrawer>
  );
}

function runsOf(runs: readonly AutomationRunView[], taskId: string): readonly AutomationRunView[] {
  return runs.filter((run) => run.taskId === taskId).sort((left, right) => right.at - left.at);
}

function latestRunOf(
  runs: readonly AutomationRunView[],
  taskId: string,
): AutomationRunView | undefined {
  return runsOf(runs, taskId)[0];
}

/**
 * 标识 → 名字。**查不到就退回标识**：那条工作区可能已经被删了，或者这一屏还没拿到
 * 清单；此时摆出标识至少还是一条线索，而编一个名字出来不是。
 */
function workspaceNameOf(workspaces: readonly ListedWorkspace[], workspaceId: string): string {
  return workspaces.find((one) => one.id === workspaceId)?.name ?? workspaceId;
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
      <div className={styles.deleteConfirm} data-automation-delete-confirm-box={taskId}>
        <p className={styles.deleteConfirmText}>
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
