import {
  Archive,
  CornerDownLeft as ArrowElbowDownLeft,
  Maximize2 as ArrowsOut,
  ChevronLeft as CaretLeft,
  ChevronRight as CaretRight,
  MessageCircleMore as ChatCircleDots,
  MessageSquare as ChatText,
  LoaderCircle as CircleNotch,
  Clock,
  FileText,
  Folder,
  Settings as GearSix,
  Globe,
  Search as MagnifyingGlass,
  Moon,
  Plus,
  PanelLeft as Sidebar,
  PanelLeft as SidebarSimple,
  Square,
  Blocks as SquaresFour,
  Type as TextAa,
  CircleAlert as WarningCircle,
  X,
  type LucideIcon as Icon,
} from '@topos/ui/icons.js';
import { Button } from '@topos/ui/controls.js';
import type { ReactNode } from 'react';

import { SESSION_PHASE_LABELS, relativeSessionTime } from '@/features/conversation/model/index.js';
import { shortcutLabel } from '@/features/preferences/index.js';
import { segmentsOf } from '@/shared/lib/mention.js';
import { MentionChip } from '@/shared/ui/MentionChip.js';

import type { PaletteAction, PaletteGroup, PaletteItem } from '../model/palette-types.js';
import styles from './command-palette.module.css';
import { pluginSurfaceIconOf } from '@/shared/ui/PluginSurfaceIcon.js';

/** 行的 DOM id：`aria-activedescendant` 要指得到它，而结果 id 里带冒号和斜杠。 */
export function rowDomId(id: string): string {
  return `palette-row-${id.replaceAll(/[^\w-]/g, '_')}`;
}

const KIND_ICONS: Readonly<Record<PaletteItem['kind'], Icon>> = {
  task: ChatText,
  command: GearSix,
  file: FileText,
  workspace: Folder,
  extra: Globe,
};

const PHASE_ICONS: Readonly<Record<string, Icon>> = {
  'needs-input': ChatCircleDots,
  error: WarningCircle,
  queued: Clock,
  running: CircleNotch,
};

const KIND_TONES: Readonly<Record<PaletteItem['kind'], string>> = {
  task: 'slate',
  command: 'slate',
  file: 'green',
  workspace: 'cyan',
  extra: 'violet',
};

/**
 * 图标按**这一行会做什么**给，不是按它属于哪一类给。
 *
 * 十几条命令共用一枚齿轮时，列表读起来是一片相同的灰点——用户只能靠读字找行，
 * 而图标本该替他先筛一遍。
 */
const ACTION_ICONS: Partial<Record<PaletteAction['type'], Icon>> = {
  'new-task': Plus,
  'new-task-with': Plus,
  noop: X,
  'open-session': ChatText,
  'select-workspace': Folder,
  'reveal-workspace': Folder,
  'open-file': FileText,
  'reveal-file': Folder,
  'open-settings': GearSix,
  'toggle-sidebar': SidebarSimple,
  'toggle-artifacts': Sidebar,
  'toggle-scheme': Moon,
  'toggle-fullscreen': ArrowsOut,
  'focus-composer': TextAa,
  'stop-generation': Square,
  'previous-task': CaretLeft,
  'next-task': CaretRight,
  'expand-scope': Globe,
  'set-scope': Folder,
};

const ROUTE_ICONS: Readonly<Record<string, Icon>> = {
  workspaces: Folder,
  plugins: SquaresFour,
};

const ROUTE_TONES: Readonly<Record<string, string>> = {
  workspaces: 'cyan',
  plugins: 'slate',
};

function iconOf(item: PaletteItem): Icon {
  if (item.danger === true) {
    return Archive;
  }
  if (item.action.type === 'route') {
    if (item.pluginIcon !== undefined) {
      return pluginSurfaceIconOf(item.pluginIcon);
    }
    return ROUTE_ICONS[item.action.route] ?? KIND_ICONS[item.kind];
  }
  return ACTION_ICONS[item.action.type] ?? KIND_ICONS[item.kind];
}

/**
 * 选中行右端那句话——**回车按下去会发生什么**（design.md D3、UX-02）。
 *
 * 一个「打开」在这里指四件不同的事：任务行是换掉当前任务、文件行是把人带到转录屏并
 * 摊开预览、工作区行是整片切过去。只画一个 `↵` 图标等于让用户自己猜。
 *
 * 表里没有的动作不写字（只留图标）：命令行的标题本身就是那句话，再抄一遍是噪声。
 */
const ENTER_LABELS: Partial<Record<PaletteAction['type'], string>> = {
  'open-session': '打开任务',
  'open-file': '打开预览',
  'select-workspace': '切换到这个工作区',
  'reveal-file': '在文件管理器中显示',
  'reveal-workspace': '在文件管理器中打开',
  'archive-session': '归档任务',
  'new-task': '开始新任务',
  'new-task-with': '以此内容开始新任务',
  'expand-scope': '在全部工作区里搜',
};

function toneOf(item: PaletteItem): string {
  if (item.danger === true) {
    return 'danger';
  }
  if (item.action.type === 'route') {
    // 插件声明进一级的去处统一用「去处」那一档绿色，不按插件各自配色。
    return item.pluginIcon === undefined ? (ROUTE_TONES[item.action.route] ?? 'slate') : 'green';
  }
  if (item.action.type === 'new-task' || item.action.type === 'new-task-with') {
    return 'blue';
  }
  return KIND_TONES[item.kind];
}

/**
 * 把命中的那一段标出来。**用户要看得出"这一行为什么会出现在这里"**——尤其是命中在
 * 标题中段、或者命中的其实是文件扩展名的时候。
 *
 * 只标第一处：一行标题里同一个词出现两次时，第二处不标也不会让人误解，而把切分做成
 * 全局匹配要多一层循环与 key，不值。
 */
function marked(title: string, needle: string) {
  const at = needle === '' ? -1 : title.toLowerCase().indexOf(needle);
  if (at < 0) {
    return title;
  }
  return (
    <>
      {title.slice(0, at)}
      <mark className={styles.mark}>{title.slice(at, at + needle.length)}</mark>
      {title.slice(at + needle.length)}
    </>
  );
}

/**
 * 标题里的引用画成芯片，**与转录、输入区、归档列表同一枚**（`MentionChip`）。
 *
 * 不自己认一遍 `@kind{...}`：切分走 `segmentsOf`，全仓这套文法只有一份。直接摆原文的
 * 下场是用户在搜索结果里读到 `@agent{agent-a|示例助手}`——内部记法当名词抛给用户，
 * `control/rules/user-facing-copy.md` 禁令一。
 *
 * **高亮只落在文本那几段上。** 命中在芯片名字里时不标：那一段是一个整体的胶囊，往里塞
 * 半截黄底会把它读成两个东西；而这一行的可搜索文本本来就是收成人话之后的那句
 * （`palette-results.ts` 的 `matches`），用户看得见自己打的词在标题里。
 *
 * 芯片挤不下时由 `.title [data-mention-kind]` 限宽、名字自己省略（`MentionChip` 的
 * `.label`）——退化形态是"少几个字"，不是"露出原文"。
 */
function titleOf(title: string, needle: string) {
  const parts = segmentsOf(title);
  if (parts.every((part) => part.type === 'text')) {
    return marked(title, needle);
  }
  let pending = needle;
  return parts.map((part, index) => {
    if (part.type === 'mention') {
      return <MentionChip key={`m${String(index)}`} mention={part.mention} />;
    }
    const hit = pending !== '' && part.text.toLowerCase().includes(pending);
    const piece = marked(part.text, pending);
    if (hit) {
      pending = '';
    }
    return <span key={`t${String(index)}`}>{piece}</span>;
  });
}

export function PaletteRow(props: {
  readonly item: PaletteItem;
  readonly active: boolean;
  readonly now: number;
  /** 已经规范过的查询（去空白、转小写）。空串即不标。 */
  readonly needle?: string | undefined;
  readonly onRun: (item: PaletteItem) => void;
  readonly onHover?: ((item: PaletteItem) => void) | undefined;
  /** 结果列表里写出主动作那句话；动作表与吸底区不写——那儿的标题本身就是动作。 */
  readonly hint?: boolean | undefined;
}) {
  const { item } = props;
  const Icon = iconOf(item);
  const disabled = item.disabledReason !== undefined;
  const PhaseIcon = item.phase === undefined ? undefined : PHASE_ICONS[item.phase];
  return (
    <Button
      type="text"
      htmlType="button"
      role="option"
      id={rowDomId(item.id)}
      aria-selected={props.active}
      aria-disabled={disabled}
      data-palette-row={item.id}
      data-active={String(props.active)}
      data-disabled={String(disabled)}
      data-danger={item.danger === true ? 'true' : 'false'}
      className={styles.row ?? ''}
      // 选中态跟着鼠标走，好让"看得见的那一行"与"回车会执行的那一行"永远是同一行。
      onMouseMove={() => {
        if (!props.active) {
          props.onHover?.(item);
        }
      }}
      onClick={() => props.onRun(item)}
    >
      <span className={styles.badge} data-tone={toneOf(item)}>
        <Icon size={14} />
      </span>
      <span className={styles.title}>{titleOf(item.title, props.needle ?? '')}</span>
      {item.subtitle === undefined ? null : <span className={styles.sub}>{item.subtitle}</span>}
      {item.disabledReason === undefined ? null : (
        <span className={styles.sub}>{item.disabledReason}</span>
      )}
      {item.phase === undefined || PhaseIcon === undefined ? null : (
        <span className={styles.state} data-phase={item.phase}>
          <PhaseIcon size={12} />
          {SESSION_PHASE_LABELS[item.phase]}
        </span>
      )}
      {item.at === undefined ? null : (
        <span className={styles.meta}>{relativeSessionTime(item.at, props.now)}</span>
      )}
      {item.meta === undefined ? null : <span className={styles.meta}>{item.meta}</span>}
      {item.binding === undefined ? null : (
        <span className={styles.key}>{shortcutLabel(item.binding)}</span>
      )}
      {props.active && !disabled ? (
        /*
         * `data-palette-enter` 放的是**动作类型**而不是那句话：用例要守的是"这句提示
         * 由这一行的动作决定"，不是"这几个字长这样"（`topos/no-presentation-assertion`）。
         */
        <span className={styles.enter} data-palette-enter={item.action.type}>
          <ArrowElbowDownLeft size={12} />
          {props.hint === true && ENTER_LABELS[item.action.type] !== undefined
            ? ENTER_LABELS[item.action.type]
            : null}
        </span>
      ) : null}
    </Button>
  );
}

export function PaletteGroups(props: {
  readonly groups: readonly PaletteGroup[];
  readonly activeId: string | undefined;
  readonly now: number;
  readonly needle?: string | undefined;
  readonly onRun: (item: PaletteItem) => void;
  readonly onHover: (item: PaletteItem) => void;
}) {
  return (
    <>
      {props.groups.map((group) => (
        <div key={group.id}>
          <div className={styles.group} role="presentation">
            {group.title}
            {group.hint === undefined ? null : (
              <span className={styles.groupHint}>{group.hint}</span>
            )}
          </div>
          {group.items.map((item) => (
            <PaletteRow
              key={item.id}
              item={item}
              active={item.id === props.activeId}
              now={props.now}
              needle={props.needle}
              onRun={props.onRun}
              onHover={props.onHover}
              hint
            />
          ))}
        </div>
      ))}
    </>
  );
}

/** 空态、失败与破坏性确认共用的那一块说明。**三段式的第三段由调用方摆成可执行的行。** */
function noticeIcon(kind: 'empty' | 'error' | 'confirm') {
  if (kind === 'error') {
    return <WarningCircle size={14} />;
  }
  return kind === 'confirm' ? <Archive size={14} /> : <MagnifyingGlass size={14} />;
}

export function PaletteNotice(props: {
  readonly kind: 'empty' | 'error' | 'confirm';
  readonly title: string;
  readonly body: string;
  readonly children?: ReactNode;
}) {
  return (
    <div
      className={styles.notice}
      data-palette-notice={props.kind}
      {...(props.kind === 'confirm' ? { 'data-palette-confirm': '' } : {})}
      role="status"
    >
      <span className={styles.badge} data-tone={props.kind === 'error' ? 'danger' : 'slate'}>
        {noticeIcon(props.kind)}
      </span>
      <div>
        <h4 className={styles.noticeTitle}>{props.title}</h4>
        <p className={styles.noticeBody}>{props.body}</p>
        {props.children}
      </div>
    </div>
  );
}
