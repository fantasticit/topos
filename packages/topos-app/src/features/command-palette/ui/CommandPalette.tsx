import { useTaskManagement } from '@/features/conversation/index.js';
import {
  CornerDownLeft as ArrowElbowDownLeft,
  Folder,
  Search as MagnifyingGlass,
  X,
} from '@topos/ui/icons.js';
import { Button } from '@topos/ui/controls.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { UiSession } from '@/features/conversation/model/index.js';
import type { AppShortcuts } from '@/features/preferences/model/index.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { mentionPlainText } from '@/shared/lib/mention.js';
import { useOpenOverlay } from '@/shared/ui/overlay-registry.js';
import { useOverlayPresence } from '@/shared/ui/use-overlay-presence.js';

import { paletteCommands, type PaletteRouteEntry } from '../model/palette-commands.js';
import { escapeStep, flattenItems } from '../model/palette-nav.js';
import { paletteViewOf, type PaletteFile, type PaletteInput } from '../model/palette-results.js';
import { rowActions } from '../model/palette-row-actions.js';
import type { PaletteAction, PaletteItem, PaletteScope } from '../model/palette-types.js';
import styles from './command-palette.module.css';
import { paletteKeyHandler } from './palette-keys.js';
import { PaletteBody } from './PaletteBody.js';
import { PaletteRow, rowDomId } from './PaletteRows.js';
import { useContentHits, type SearchTaskContent } from './use-content-hits.js';

const SCOPES: readonly { readonly id: PaletteScope; readonly label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'task', label: '任务' },
  { id: 'command', label: '命令' },
  { id: 'workspace', label: '工作区' },
];

/** 文件那一格的胶囊排在「命令」之后、「工作区」之前；没有文件来源就不摆。 */
function scopesOf(filesTitle: string | undefined) {
  if (filesTitle === undefined) {
    return SCOPES;
  }
  const file = { id: 'file' as const, label: filesTitle };
  return [...SCOPES.slice(0, 3), file, ...SCOPES.slice(3)];
}

export interface CommandPaletteProps {
  readonly open: boolean;
  readonly shortcuts: AppShortcuts;
  readonly workspaceId: string;
  readonly sessions: readonly UiSession[];
  readonly workspaces: readonly ListedWorkspace[];
  readonly files: readonly PaletteFile[];
  /** 文件那一档的标题；不给即没有文件来源，那一组与胶囊都不出现。 */
  readonly filesTitle?: string | undefined;
  /** 插件声明进侧栏一级的界面，「前往」组按侧栏顺序列出。 */
  readonly primaryRoutes?: readonly PaletteRouteEntry[] | undefined;
  /** 平台「插件」入口在 order 数轴上的位置（与插件声明的 order 同轴）。 */
  readonly pluginsOrder?: number | undefined;
  readonly busy: boolean;
  readonly currentSessionId?: string | undefined;
  readonly scheme: 'light' | 'dark';
  /** 这个工作区的文件读不到了——那一档要说出来，而不是装成"没有文件"。 */
  readonly filesUnavailable?: boolean | undefined;
  readonly onClose: () => void;
  readonly onAction: (action: PaletteAction) => void;
  /**
   * 把范围扩大到全部工作区。**首版唯一的慢查询**：它要跨工作区再拉一次任务与文件，
   * 由组合根去做；抛错即失败态，面板降级到当前工作区已有的结果（design.md D5）。
   */
  readonly onExpandScope?: ((signal: AbortSignal) => Promise<void>) | undefined;
  /** 去宿主搜任务正文；不给即任务只按标题匹配。 */
  readonly searchContent?: SearchTaskContent | undefined;
}

/**
 * 命令面板。一个输入框同时承担搜索与命令（design.md D1）。
 *
 * **面板自己不做任何一件事**：每一行的 `PaletteAction` 交给组合根去翻译成既有的
 * dispatch 或宿主调用。这一层只负责"选中哪一行、按下去算数不算数"。
 */
const CLOSED_VIEW: ReturnType<typeof paletteViewOf> = {
  groups: [],
  extras: [],
  counts: { all: 0, task: 0, command: 0, file: 0, workspace: 0 },
};

export function CommandPalette(props: CommandPaletteProps) {
  const taskManagement = useTaskManagement();
  const presence = useOverlayPresence(props.open);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<PaletteScope>('all');
  /**
   * 用户用方向键**挑中**的那一行。**它不等于当前选中行**：列表一变，挑中的那一行可能
   * 已经不在了，那时当前选中行落回第一行（见下面的 `activeId`）。
   */
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const [actionsFor, setActionsFor] = useState<PaletteItem | undefined>(undefined);
  const [confirming, setConfirming] = useState<PaletteItem | undefined>(undefined);
  const [wide, setWide] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  /** 这次慢查询已经等了多久（秒，一位小数）。**要让用户看见时间在走**，否则等同卡死。 */

  const field = useRef<HTMLInputElement>(null);
  /** 唤起面板之前焦点在哪儿。**关掉之后要还回去**，否则键盘用户被丢回 `<body>`。 */
  const opener = useRef<HTMLElement | null>(null);
  /**
   * 这一次选中行的变化**是不是键盘引起的**。
   *
   * 只有键盘那一路要把行滚进视野：鼠标划过的那一行本来就在眼皮底下，替它滚一次会把
   * 列表在指针底下抽走。
   */
  const byKeyboard = useRef(false);
  // 这一次慢查询的编号。取消与超时之后回来的那一份结果不许再写状态。
  const attempt = useRef<AbortController | undefined>(undefined);
  useOpenOverlay(props.open);

  // "现在"在面板打开时钉一次：每次重渲染都读钟的话，列表里的相对时间会在滚动中途翻篇。
  const [now, setNow] = useState(() => Date.now());

  /*
   * **关着时什么都不算，开着时按输入记住。** 面板常驻挂载在根组件下、随每一帧重渲，而
   * 这里的派生是对全部任务与文件的几遍遍历（解析标题、排序、按工作区计数）。它从前排在
   * 下面那句「关着就不画」之前，于是关着的面板每帧照样全算一遍。
   */
  const present = presence.present;
  const { shortcuts, busy, currentSessionId, scheme, workspaceId, sessions, workspaces, files } =
    props;
  const filesTitle = props.filesTitle;
  const primaryRoutes = props.primaryRoutes;
  const pluginsOrder = props.pluginsOrder;
  const contentHits = useContentHits({
    open: present,
    query,
    scope,
    workspaceId,
    allWorkspaces: wide,
    search: props.searchContent,
  });
  const { groups, extras, counts } = useMemo(() => {
    if (!present) {
      return CLOSED_VIEW;
    }
    const commands = paletteCommands({
      shortcuts,
      busy,
      currentSessionId,
      scheme,
      primaryRoutes,
      pluginsOrder,
    });
    const input: PaletteInput = {
      query,
      contentHits,
      scope,
      workspaceId,
      allWorkspaces: wide,
      sessions,
      workspaces,
      files,
      filesTitle,
      commands,
    };
    return paletteViewOf(input);
  }, [
    present,
    shortcuts,
    busy,
    currentSessionId,
    scheme,
    query,
    contentHits,
    scope,
    workspaceId,
    wide,
    sessions,
    workspaces,
    files,
    filesTitle,
    primaryRoutes,
    pluginsOrder,
  ]);
  /*
   * **"一条都没找到"不等于结果为空**：命令组里永远还有一条"以这句话开始新任务"。
   * 只剩它的时候才是空态——那时它与扩大范围一起挪到吸底区，上面换成一段说明
   * （UX-04 中）。
   */
  const only = groups.length === 1 ? (groups[0]?.items ?? []) : [];
  const fallbackOnly = only.length === 1 && only[0]?.id === 'command:new-task-with';
  const listed = fallbackOnly ? [] : groups;
  const pinned = fallbackOnly ? [...only, ...extras] : extras;
  const actionRows = actionsFor === undefined ? [] : rowActions(actionsFor, props.workspaceId);
  const items = actionsFor === undefined ? flattenItems(listed, pinned) : actionRows;
  /*
   * **当前选中行是算出来的，不是存下来的。**
   *
   * 存一格再拿 effect 去同步的话，"列表变了要不要把选中行拉回第一行"就成了渲染之后的
   * 补救：中间那一帧里 `aria-activedescendant` 指着一行已经不存在的结果，读屏会念出
   * 一条刚刚消失的东西。算出来则没有中间态。
   */
  const activeId =
    picked !== undefined && items.some((item) => item.id === picked) ? picked : items[0]?.id;
  const current = items.find((item) => item.id === activeId);
  /*
   * 读屏要指向的那一行。**确认盖着时是 `undefined`**：那一层把结果区与吸底区都换成了
   * 说明文字，这时候还指着某一行，等于让 `aria-activedescendant` 指向一个不在 DOM 里
   * 的 id——读屏在这一屏什么都读不出来。
   */
  const activeDescendant =
    activeId === undefined || confirming !== undefined ? undefined : rowDomId(activeId);

  useEffect(() => {
    if (!props.open) {
      attempt.current?.abort();
      attempt.current = undefined;
      // 关掉了：焦点还给唤起它的那个元素（侧栏那枚放大镜、或用户按快捷键时所在之处）。
      const back = opener.current;
      opener.current = null;
      back?.focus?.();
      return;
    }
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery('');
    setScope('all');
    setPicked(undefined);
    setActionsFor(undefined);
    setConfirming(undefined);
    setWide(false);
    setPending(false);
    setFailed(false);
    setNow(Date.now());
    field.current?.focus();
  }, [props.open]);

  useEffect(() => {
    /*
     * **键盘选到哪一行，就把哪一行滚进来。**
     *
     * 列表比面板高（空查询那一屏就已经列到第八条任务），只改选中底色而不滚动的话，
     * 用户按着下箭头，屏幕上什么都不动——他以为按键没生效。
     *
     * `block: 'nearest'` 是关键：已经在视野里的行一动不动，只有走出去的那一行才滚，
     * 而且只滚最少的距离。`scrollIntoView` 在 jsdom 里没有实现，因此是可选调用。
     */
    if (!byKeyboard.current || activeId === undefined) {
      return;
    }
    byKeyboard.current = false;
    document.getElementById(rowDomId(activeId))?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  if (!presence.present) {
    return null;
  }

  const close = () => {
    attempt.current?.abort();
    attempt.current = undefined;
    props.onClose();
  };

  const run = (item: PaletteItem) => {
    if (item.disabledReason !== undefined) {
      return;
    }
    if (item.danger === true) {
      setConfirming(item);
      setActionsFor(undefined);
      return;
    }
    if (item.action.type === 'expand-scope') {
      void expand();
      return;
    }
    if (item.action.type === 'set-scope') {
      setScope(item.action.scope);
      setQuery('');
      return;
    }
    props.onAction(item.action);
    close();
  };

  const expand = async () => {
    if (pending) {
      return;
    }
    const request = new AbortController();
    attempt.current = request;
    setPending(true);
    setFailed(false);
    try {
      await props.onExpandScope?.(request.signal);
      if (attempt.current === request) {
        setWide(true);
      }
    } catch {
      if (attempt.current === request) {
        setFailed(true);
      }
    } finally {
      if (attempt.current === request) {
        attempt.current = undefined;
        setPending(false);
      }
    }
  };

  const startNewTask = () => {
    const text = query.trim();
    if (text === '') {
      return;
    }
    props.onAction({ type: 'new-task-with', text });
    close();
  };

  const escape = () => {
    if (confirming !== undefined) {
      setConfirming(undefined);
      return;
    }
    const step = escapeStep({ actionsOpen: actionsFor !== undefined, pending, query });
    if (step === 'close-actions') {
      setActionsFor(undefined);
      return;
    }
    if (step === 'cancel-pending') {
      // 后台请求仍可能返回，但容器和面板都不再消费这次结果。
      attempt.current?.abort();
      attempt.current = undefined;
      setPending(false);
      return;
    }
    if (step === 'clear-query') {
      setQuery('');
      return;
    }
    close();
  };

  const onChange = (value: string) => {
    // 上一次扩大搜索失败的那块说的是上一次查询的事，换了查询就不再成立。
    setFailed(false);
    if (value.startsWith('>')) {
      setScope('command');
      setQuery(value.slice(1));
      return;
    }
    setQuery(value);
  };

  const onKeyDown = paletteKeyHandler(
    {
      shortcuts: props.shortcuts,
      items,
      listed,
      pinned,
      activeId,
      current,
      actionsOpen: actionsFor !== undefined,
      confirming: confirming !== undefined,
      query,
      scope,
      hasRowActions: current !== undefined && rowActions(current, props.workspaceId).length > 0,
    },
    {
      close,
      escape,
      pick: (id) => {
        byKeyboard.current = true;
        setPicked(id);
      },
      run,
      acceptConfirm: () => {
        if (confirming !== undefined) {
          props.onAction(confirming.action);
          close();
        }
      },
      openActions: () => setActionsFor(current),
      closeActions: () => setActionsFor(undefined),
      startNewTask,
      setScope,
      expand: () => void expand(),
    },
  );

  const scopeNote = wide ? '范围：全部工作区' : `范围：工作区「${workspaceName(props)}」`;
  /*
   * **挂到 `document.body` 上，不留在应用外壳里。**
   *
   * 遮罩是 `position: fixed`，而外壳那一层有做玻璃质感的祖先（`backdrop-filter`）——
   * 那会给 fixed 元素新建一个包含块，于是"铺满视口"变成"铺满内容区"：窄窗口下面板
   * 被侧栏挤出去一截，右边直接裁掉（实测截到过一次）。
   */
  return createPortal(
    <div
      className={styles.mask}
      data-closing={String(!props.open)}
      aria-hidden={!props.open}
      inert={!props.open}
      onAnimationEnd={(event) => {
        if (
          event.target === event.currentTarget ||
          (event.target as Element).parentElement === event.currentTarget
        ) {
          presence.completeExit();
        }
      }}
      onMouseDown={close}
    >
      <div
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label="搜索与命令"
        data-palette=""
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className={styles.query}>
          <MagnifyingGlass size={18} />
          <input
            ref={field}
            className={styles.field}
            data-palette-input=""
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-listbox"
            aria-label="搜索任务、文件，或输入命令"
            {...(activeDescendant === undefined
              ? {}
              : { 'aria-activedescendant': activeDescendant })}
            placeholder="搜索任务、文件，或输入命令"
            value={scope === 'command' ? `>${query}` : query}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <span className={styles.count} role="status" aria-live="polite">
            {query.trim() === '' ? '' : `${String(counts.all)} 项结果`}
          </span>
          <Button
            type="text"
            htmlType="button"
            className={styles.close ?? ''}
            aria-label="关闭面板"
            icon={<X size={16} />}
            onClick={close}
          />
        </div>

        <div className={styles.scopes}>
          {taskManagement ? (
            <Button
              type="text"
              onClick={() => {
                props.onClose();
                taskManagement.open('search');
              }}
            >
              正文检索
            </Button>
          ) : null}
          {scopesOf(filesTitle).map((one) => (
            <Button
              key={one.id}
              type="text"
              htmlType="button"
              className={styles.chip ?? ''}
              data-palette-scope={one.id}
              data-on={String(scope === one.id)}
              aria-pressed={scope === one.id}
              onClick={() => {
                setScope(one.id);
                // 键盘处理挂在输入框上；焦点留在按钮上的话，此后 Esc / 方向键 / 回车全不响应。
                field.current?.focus();
              }}
            >
              {one.label}
              {one.id === 'all' || query.trim() === '' ? null : (
                <span>{String(counts[one.id])}</span>
              )}
            </Button>
          ))}
          <span className={styles.scopeNote}>
            <Folder size={14} />
            {scopeNote}
          </span>
        </div>

        <PaletteBody
          listed={listed}
          pinned={pinned}
          actionRows={actionRows}
          actionsOpen={actionsFor !== undefined}
          activeId={activeId}
          now={now}
          needle={query.trim().toLowerCase()}
          pending={pending}
          failed={failed}
          filesUnavailable={props.filesUnavailable === true}
          onNarrowBack={() => setFailed(false)}
          emptyTitle={fallbackOnly ? `未找到与「${query.trim()}」匹配的内容` : undefined}
          emptyBody={`当前只在${scopeNote.replace('范围：', '')}内按任务标题、命令名与文件名匹配。可以扩大范围再搜一次，或直接用这句话开始一个新任务。`}
          confirmSubject={confirming === undefined ? undefined : subjectOf(props, confirming)}
          onRun={run}
          onHover={(item) => setPicked(item.id)}
          onRetry={() => void expand()}
        />

        {confirming === undefined ? (
          <div className={styles.footer}>
            <span className={styles.footerItem}>
              <span className={styles.key}>↑</span>
              <span className={styles.key}>↓</span>选择
            </span>
            <span className={styles.footerItem}>
              <ArrowElbowDownLeft size={12} />
              打开
            </span>
            <span className={styles.footerItem}>
              <span className={styles.key}>→</span>更多动作
            </span>
            {query.trim() === '' ? null : (
              <span className={styles.footerItem}>
                <span className={styles.key}>⌘</span>
                <span className={styles.key}>↵</span>以此内容开始新任务
              </span>
            )}
            <span className={`${styles.footerItem} ${styles.footerRight}`}>仅按标题匹配</span>
          </div>
        ) : (
          <div className={styles.pinned}>
            <PaletteRow
              item={{
                id: 'confirm:accept',
                kind: 'command',
                title: '归档',
                danger: true,
                action: confirming.action,
              }}
              active
              now={now}
              onRun={() => {
                props.onAction(confirming.action);
                close();
              }}
            />
            <PaletteRow
              item={{
                id: 'confirm:cancel',
                kind: 'command',
                title: '取消',
                action: { type: 'noop' },
              }}
              active={false}
              now={now}
              onRun={() => setConfirming(undefined)}
            />
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function workspaceName(props: CommandPaletteProps): string {
  return props.workspaces.find((one) => one.id === props.workspaceId)?.name ?? '未选择';
}

/**
 * 确认里要说出**被归档的是哪一条任务**。
 *
 * 取自那条任务本身而不是动作行的标题——动作行叫「归档任务」，把它填进确认框会得到
 * 「归档任务「归档任务」？」这种没人看得懂的句子。
 */
function subjectOf(props: CommandPaletteProps, item: PaletteItem): string {
  const action = item.action;
  if (action.type !== 'archive-session') {
    return mentionPlainText(item.title);
  }
  const target = props.sessions.find((one) => one.sessionId === action.sessionId);
  /*
   * **这一格只吃字符串**（确认句子是 `归档任务「…」？`），画不了芯片。收成人话，
   * 否则用户读到的是 `归档任务「@agent{agent-a|示例助手} 你好」？`。
   */
  return mentionPlainText(target?.title ?? target?.preview ?? item.title);
}
