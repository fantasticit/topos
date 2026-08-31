/**
 * 「定时任务」这一屏与宿主之间那条线。
 *
 * ## 三条纪律
 *
 *  1. **没打开这一页就一次都不问。** `@topos/plugin-automation.list` 在任务文档被手工改坏时会抛错
 *     （宿主那侧 `AUTOMATION_TASK_CORRUPT` 用例守着），而那时用户可能正在对话页——
 *     一个与他此刻做的事毫无关系的失败跳到脸上，是最糟的那种打扰。**判据是路由**，
 *     由这里自己判而不是让调用方算一个布尔喂进来：那条规则（"这一页叫什么"）本来
 *     就属于这一块，散在调用点上迟早会有一处写错，而写错的现象是这一页永远不刷新。
 *  2. **失败落进这一屏自己的状态，不进全局那条错误带。** 那条带子挂在输入框旁边，
 *     说的是"您刚才那一下没成"；这里的失败是"这一页读不出来"，两者的下一步毫不相干。
 *  3. **快照住在插件页面里**，不进入 App 的全局状态。页面的挂载生命周期由通用 UI
 *     registry 管理；宿主不认识定时任务的数据结构。
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';

import {
  deleteAutomationTask,
  loadAutomation,
  newAutomationTaskId,
  readAutomationTask,
  saveAutomationTask,
  type LoadAutomation,
} from './automation-commands.js';
import {
  automationDraftOf,
  emptyAutomationDraft,
  type AutomationDraft,
  type AutomationTaskFields,
} from './automation-draft.js';
import type { SummonRef } from '@topos/core/protocol';
import { localTimeZone } from './automation-time.js';
import {
  emptyAutomation,
  type AutomationEditing,
  type AutomationPort as AutomationHostPort,
  type AutomationSnapshot,
} from './automation-view.js';
import type {
  AutomationBridge as HostBridge,
  AutomationLiveAction as LiveAction,
  CapabilityRow,
} from './contracts.js';
import { AUTOMATION_UI_ROUTE } from './identity.js';

/**
 * 这一屏能对宿主做的事，**加上一格只有这一层说得出的处境**。
 *
 * 它比 `automation-view.ts` 那一份宽一格：那份说的是"这一屏画得出什么"，而这一块被
 * 停用与否是**能力块表**上的事实，跟宿主的 `automation.*` 一个字都不相干。调用方要接的
 * 是"这个 hook 回什么"，因此这个名字从这里导出，不必再去认识底下那个数据模块。
 */
export interface AutomationPort extends AutomationHostPort {
  /**
   * 「定时任务」这一块**被用户停用了**。
   *
   * 缺席不等于"开着"，而是**这一层还不敢下结论**：能力块那张表是空的时候（还没连上
   * 宿主、或宿主老得不回 `capability.list`）说不出这一块是开是关，而"已停用"是一句
   * 用户去插件页一看就能证伪的话。只有那张表里真有这一行、且它是关的，这一格才为真。
   */
  readonly capabilityDisabled?: boolean;
}

/** 这一块只在这条路由上取数。**名字写在这里，不写在调用点上。** */
const AUTOMATION_ROUTE = AUTOMATION_UI_ROUTE;

/** 能力块表里这一块的标识。与 `host-capabilities.ts` 那一格、`LABELS` 那一行同一个键。 */
const AUTOMATION_CAPABILITY = 'automation';

/**
 * 新建 / 编辑 / 保存 / 删除四条线各自要调的那一个。**可替换**——用例注入替身，
 * 缺省是真的那四条。
 *
 * `timeZone` 也在这里，理由是它是**新建那一刻读一次的缺省**（与宿主
 * `@topos/plugin-automation` 的 `automationTimeZone()` 同一个读数、同一个 `UTC` 兜底），
 * 此后跟着任务文档走。
 * 界面上不许另猜一个：猜出来的那个与宿主补的那个不一样时，两处都不会报错。
 */
export interface AutomationOps {
  readonly read: (bridge: HostBridge, taskId: string) => Promise<AutomationTaskFields>;
  readonly save: (
    bridge: HostBridge,
    taskId: string,
    fields: AutomationTaskFields,
  ) => Promise<AutomationTaskFields | null>;
  readonly remove: (bridge: HostBridge, taskId: string) => Promise<void>;
  readonly newTaskId: () => string;
  readonly timeZone: () => string;
}

const DEFAULT_OPS: AutomationOps = {
  read: readAutomationTask,
  save: saveAutomationTask,
  remove: deleteAutomationTask,
  newTaskId: newAutomationTaskId,
  timeZone: localTimeZone,
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

interface EditingState {
  readonly taskId: string;
  readonly draft: AutomationDraft;
  readonly existing: boolean;
  readonly saved: boolean;
  /**
   * 上一次保存的回执还原成的草稿。
   *
   * 它存在只为一件事：编辑页收到回执之后会**回头调一次 `onChange`**（那正是"用落盘后
   * 那一份刷新表单"），而那一次不是用户在改东西——把它当成改动的话，"已保存"那句话
   * 会在保存成功的下一帧自己消失，且看起来像保存没成。
   */
  readonly receipt: AutomationDraft | null;
}

const sameSummon = (left: SummonRef | null, right: SummonRef | null): boolean =>
  left === null || right === null
    ? left === right
    : left.kind === right.kind && left.id === right.id;

/** 两份草稿是不是一模一样。逐格比，**不比引用**——回执那一份是编辑页现造的。 */
function sameDraft(left: AutomationDraft, right: AutomationDraft): boolean {
  return (Object.keys(left) as (keyof AutomationDraft)[]).every((key) =>
    key === 'summon' ? sameSummon(left.summon, right.summon) : left[key] === right[key],
  );
}

type EditingSlice = Pick<
  AutomationPort,
  'onNew' | 'onEdit' | 'onDelete' | 'onSetEnabled' | 'editing' | 'actionError'
>;

/**
 * 列表上那一下：**`read` → 改一格 → `save`**，整趟走完。
 *
 * **不许拿列表那份视图去 `save`。** `asAutomationTasks` 解出来的 `AutomationTaskView`
 * 丢掉了 `prompt` / `graceSeconds` / `effectiveRange` / 间隔触发的相位锚点，用它拼一份
 * 载荷发出去，用户在列表上"顺手停一下"就把自己文档里那四格清空了——而这一整趟里
 * 没有任何一处会报错。这与 `onEdit` 必须走 `@topos/plugin-automation.read` 是同一条裁决。
 */
async function writeEnabled(
  bridge: HostBridge,
  ops: AutomationOps,
  taskId: string,
  enabled: boolean,
): Promise<void> {
  const fields = await ops.read(bridge, taskId);
  await ops.save(bridge, taskId, { ...fields, enabled });
}

/**
 * 新建 / 打开 / 保存 / 删除那四件事。
 *
 * **草稿住在这里，不住在编辑页里**：编辑页是个自足的受控组件（值进、变更出），
 * 而"往哪个标识上写"只有这一层知道——新建时它现造一个，编辑时它是打开的那一条。
 *
 * **没连上宿主就一个口子都不给**（`onNew` / `onEdit` / `onDelete` 全部缺席）：
 * 那时按钮在屏幕上但是停用的，且当场说得出为什么点不了，而不是点了没反应。
 */
function useAutomationEditing(
  bridge: HostBridge | undefined,
  ops: AutomationOps,
  refresh: () => void,
): EditingSlice {
  const [editing, setEditing] = useState<EditingState | null>(null);
  const [actionError, setActionError] = useState('');
  const opsRef = useRef(ops);
  opsRef.current = ops;
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  if (bridge === undefined) {
    return actionError === '' ? {} : { actionError };
  }

  const failWith = (error: unknown): null => {
    setActionError(messageOf(error));
    return null;
  };

  const onSubmit = async (task: AutomationTaskFields): Promise<AutomationTaskFields | null> => {
    if (editing === null) {
      return null;
    }
    try {
      const saved = await opsRef.current.save(bridge, editing.taskId, task);
      setActionError('');
      setEditing((current) =>
        current === null
          ? current
          : {
              ...current,
              existing: true,
              saved: true,
              receipt: saved === null ? null : automationDraftOf(saved),
            },
      );
      // 列表跟着落盘一起变。**这一下不关编辑页**：回执还要交回去刷新草稿。
      refreshRef.current();
      return saved;
    } catch (error) {
      return failWith(error);
    }
  };

  return {
    ...(actionError === '' ? {} : { actionError }),
    onNew: () => {
      setActionError('');
      setEditing({
        taskId: opsRef.current.newTaskId(),
        draft: emptyAutomationDraft(opsRef.current.timeZone()),
        existing: false,
        saved: false,
        receipt: null,
      });
    },
    /*
     * **打开一条走 `@topos/plugin-automation.read`。** 列表那一份（`AutomationTaskView`）没有
     * `prompt`、没有 `graceSeconds`、没有 `effectiveRange`、间隔触发也没有相位锚点
     * ——拿它开草稿，用户"打开又保存"一次就把这四格静默改掉了。
     */
    onEdit: (taskId: string) => {
      setActionError('');
      void opsRef.current.read(bridge, taskId).then((fields) => {
        setEditing({
          taskId,
          draft: automationDraftOf(fields),
          existing: true,
          saved: false,
          receipt: null,
        });
      }, failWith);
    },
    /*
     * **列表上那个开关。** 它与 `onEdit` 走同一条路（先 `@topos/plugin-automation.read` 取回完整那
     * 一份），差别只在于它不摆编辑页：改一格、写回去、让列表跟着重取。
     *
     * 失败落在 `actionError` 上——那一段说的是"您刚才那一下没成"，而屏幕上其余东西
     * 仍然是真的。**这里不在本地先把开关拨过去**：拨过去再回滚，用户会看到一次
     * 无法解释的闪动；列表这一份始终是盘上那一份的投影。
     */
    onSetEnabled: (taskId: string, enabled: boolean) => {
      setActionError('');
      void writeEnabled(bridge, opsRef.current, taskId, enabled).then(() => {
        refreshRef.current();
      }, failWith);
    },
    onDelete: (taskId: string) => {
      setActionError('');
      void opsRef.current.remove(bridge, taskId).then(() => {
        // 删掉的正是打开着的那一条时，编辑页跟着关——留着它等于让用户编辑一份不在了的东西。
        setEditing((current) => (current?.taskId === taskId ? null : current));
        refreshRef.current();
      }, failWith);
    },
    ...(editing === null
      ? {}
      : { editing: editingViewOf(editing, setEditing, setActionError, onSubmit) }),
  };
}

/**
 * 打开着的那一份 → 交给这一屏的 `editing`。
 *
 * **单独成一个函数是为了让上面那个 hook 留在行数上限之内**，不是多一层抽象：这里
 * 一条裁决都没有。唯一要留神的那一点写在 `EditingState.receipt` 上——编辑页收到保存
 * 回执之后会回头调一次 `onChange`，那一次不是用户在改东西。
 */
function editingViewOf(
  editing: EditingState,
  setEditing: Dispatch<SetStateAction<EditingState | null>>,
  setActionError: (message: string) => void,
  onSubmit: (task: AutomationTaskFields) => Promise<AutomationTaskFields | null>,
): AutomationEditing {
  return {
    draft: editing.draft,
    existing: editing.existing,
    saved: editing.saved,
    onChange: (next: AutomationDraft) => {
      setEditing((current) =>
        current === null
          ? current
          : {
              ...current,
              draft: next,
              saved: current.receipt !== null && sameDraft(next, current.receipt),
            },
      );
    },
    onSubmit,
    onClose: () => {
      setEditing(null);
      setActionError('');
    },
  };
}

export function useAutomation(
  bridge: HostBridge | undefined,
  route: string,
  snapshot: AutomationSnapshot,
  dispatch: (action: LiveAction) => void,
  /**
   * 能力块这一轮的处境。这一块关着时那一页要说得出为什么（见 {@link disabledOf}）。
   *
   * **必填，刻意不给缺省。** 给一个 `[]` 缺省的话，调用点漏传不会有任何编译错误，
   * 而漏传的现象恰好是"永远不下结论"——屏幕上什么都不会变，用例也不会红。
   * 本仓吃过这个亏（`orphanJobsOf` 有实现、有用例、有导出，全仓零调用者）。
   */
  capabilities: readonly CapabilityRow[],
  /** 取数那一层。**可替换**——用例注入替身，缺省是真的那两条 RPC。 */
  load: LoadAutomation = loadAutomation,
  /** 写那一半。同样可替换，缺省是真的那四条。 */
  ops: AutomationOps = DEFAULT_OPS,
): AutomationPort {
  const [round, setRound] = useState(0);
  const active = route === AUTOMATION_ROUTE;

  /*
   * `load` 与 `dispatch` 走 ref：调用方每次渲染都新造一个闭包，进依赖数组就是
   * 每渲染一次取一次——而每一次都是一轮 RPC。
   */
  const loadRef = useRef(load);
  loadRef.current = load;
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  useEffect(() => {
    if (!active || bridge === undefined) {
      return;
    }
    // 这一轮的结果回来时用户可能已经切走了。**过期的那一份不许再写进状态**：
    // 写进去的表现是他切回来时看到的是上一轮的残影，而没有任何一处说得出为什么。
    let live = true;
    void loadRef
      .current(bridge)
      .then((next) => {
        if (live) {
          dispatchRef.current({ type: 'hydrate', automation: next });
        }
      })
      .catch((error: unknown) => {
        if (live) {
          dispatchRef.current({ type: 'hydrate', automation: failedAutomation(error) });
        }
      });
    return () => {
      live = false;
    };
  }, [bridge, active, round]);

  const onRefresh = useCallback(() => {
    setRound((one) => one + 1);
  }, []);
  const editing = useAutomationEditing(bridge, ops, onRefresh);

  // **没连上宿主就不摆刷新钮**：点下去必然什么都不会发生。
  return {
    ...snapshot,
    ...(bridge === undefined ? {} : { onRefresh }),
    ...editing,
    ...(disabledOf(capabilities) ? { capabilityDisabled: true } : {}),
  };
}

/**
 * 这一块是不是**被用户关掉了**。照 `use-mcp.ts` 的形态读那张表，但多问一句"表上有没有
 * 这一行"。
 *
 * ```ts
 * capabilities.some((capability) => capability.id === 'automation' && capability.enabled)
 * ```
 *
 * 这一行本身够判"开着"，**不够判"关着"**：空表有两种来路（还没连上宿主、宿主老得不回
 * `capability.list`），两种都不是"用户关掉了它"。把它们一并读成停用，界面会在开场那一帧
 * 对一个什么都没做的用户宣布他停用了这一块——而他去插件页一看，那一格明明开着。
 *
 * MCP 那一侧不必分这两档：它关着时整块管理端口缺席，而"缺席"本来就同时覆盖"没连上"。
 * 这一页不一样——它关着时**照样列得出已建的任务**（`host-capabilities.ts` 那一格明写
 * 这一条），因此屏幕上要多出的是一句话，而一句话必须是真的。
 */
function disabledOf(capabilities: readonly CapabilityRow[]): boolean {
  const enabled = capabilities.some(
    (capability) => capability.id === AUTOMATION_CAPABILITY && capability.enabled,
  );
  const listed = capabilities.some((capability) => capability.id === AUTOMATION_CAPABILITY);
  return listed && !enabled;
}

/**
 * 一次读不成落成的那份快照。
 *
 * **任务与运行记录一并清空**，不留上一次读到的那份：把过期的清单摆在一句"读不出来"
 * 旁边，用户没法判断屏幕上这几条是此刻的事实还是十分钟前的残影。
 */
function failedAutomation(error: unknown): AutomationSnapshot {
  return {
    ...emptyAutomation(),
    error: error instanceof Error ? error.message : String(error),
  };
}
