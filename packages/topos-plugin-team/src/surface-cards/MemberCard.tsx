/**
 * 名册上的**一位成员一张卡**。它是这一位在转录里**唯一**的落点（`design.md` D10）。
 *
 * 此前同一位成员画两份：这张卡（他是谁、到哪一步、得出了什么）与转录里那一个顶层
 * 执行段（他在哪个目录、此刻在干什么）。名字两遍、运行方式两遍、状态两遍——一处写
 * 「运行中」一处写「执行中」——而目录只在后者、结论只在前者，两处都不完整。
 *
 * 合并之后一张卡里是四档密度（D12），从上到下：
 *
 * ```
 * ┌────────────────────────────────────────────────────────────┐
 * │ [脸] 复核  Codex  本机·Codex  ●运行中        /Users/…/code │ ← 身份，定高、永不收缩
 * │ ▸ 从代码侧定位导入导出问题的根因与修复面                    │ ← 领的是什么活（点开是原文）
 * │ │ 先把导入与导出共用的那份模型摸清楚                        │ ← 动作，一条导轨，平铺进对话流
 * │ │ 执行命令 rg -n 'slideLayout' …                            │
 * │ ── 结论 ───────────────────────────────────────────────    │ ← 结论，满宽、正文字号
 * └────────────────────────────────────────────────────────────┘
 * ```
 *
 * **执行导轨回到卡里**（执行导轨 B1，design §23.22）：外部运行时把成员执行的段落、工具步骤与状态经
 * 成员运行时槽交回本插件（`MemberRuntimeTask.onActivity`），折成卡上的 `trail`，由 `@topos/ui` 的
 * `ProcessSteps` 画：工具与思考用转录里同一张过程卡，段落用同一种正文容器。
 */
import { Button } from '@topos/ui/controls.js';
import { CaretDown, CaretRight } from '@phosphor-icons/react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';

import { expertIdentityOf, seededIdentityOf } from '@topos/ui/shared/lib/agent-identity.js';
import { processState } from '@topos/ui/shared/lib/process-names.js';
import { AgentAvatar } from '@topos/ui/shared/ui/AgentAvatar.js';
import { MarkdownBody } from '@topos/ui/shared/ui/MarkdownBody.js';
import { ProcessSteps } from '@topos/ui/shared/ui/ProcessSteps.js';
import { AgentProductIcon, agentProductProviderOf } from '../surface/AgentProductIcon.js';

import { BRAND_NAME } from '../brand.js';
import { localAgentLabelOf } from '../runtime-label.js';
import type { MemberTrailEntry } from '../protocol/member-cards.js';
import type { TeamMemberRow } from './model.js';
import { beamGeometryOf } from './beam-geometry.js';
import styles from './member-board.module.css';

/**
 * 名册那一格上写什么。
 *
 * **名字空掉时不许画一张只有图标的空卡**——续传时可能只收到状态帧（那一帧按协议
 * 不带名字），此前那种情况下名册上是一张什么都没有的卡片，比不画还糟：用户看到
 * 一个方块，说不出它是谁、也说不出它是什么。退到类别词，且**绝不退到不透明标识**。
 */
export function rosterName(name: string): string {
  return name.trim() === '' ? MEMBER_KIND_LABEL : name;
}

/** 名字编不出来时的类别词（本插件拥有；平台 `@topos/ui` 不持有成员语义）。 */
const MEMBER_KIND_LABEL = '成员';

/**
 * 名字旁边那一格「用的是谁的本事」。只要事件给了专家，就必须摆出来。
 *
 * 两格各自回答一个问题（团里的哪个位置 / 这个位置上用的是谁的本事），所以缺省两个
 * 都要。展示名完全相同时省掉第二份文字，但专家字段仍用于头像与身份解析。
 */
function roleAsideOf(member: TeamMemberRow): string | undefined {
  if (member.expert.trim() === '') {
    return undefined;
  }
  const role = expertIdentityOf(member.expert).label;
  if (role === rosterName(member.member)) {
    return undefined;
  }
  /*
   * **认不出的专家标识，在本机执行那一档不摆。**
   *
   * 专家表认不出时 `expertIdentityOf` 原样返回标识——那条退路本身是对的（不吞掉、
   * 也不编一个名字）。但本机 CLI 那一档的标识长成 `local-claude-code` / `local-codex`，
   * 它是**内部标识**，屏幕上一个都不该有（`control/rules/ux-design-principles.md` §5.1，
   * 实测截图里两张卡各吐了一个）。
   *
   * 少这一格什么都没丢：它要说的"用的是谁的本事"，此刻由脸上那枚品牌标志和右边
   * 「本机 · Codex」那一格各说了一遍。**认得出的专家照摆**（`fact-checker` → 「事实核查员」），
   * 那是一句人话，也确实是第二个问题的答案。
   */
  return role === member.expert && member.execution?.kind === 'local-cli' ? undefined : role;
}

/**
 * 这张卡该摆出来的**收场原因**（协议 `member.status.reason`）。
 *
 * 空串不摆：那是"上游明确无可奉告"，摆一个空框比不摆更糟——用户会以为界面又吞了
 * 什么。它与"上游没说"仍然分得开，分辨落在卡片根节点的 `data-fail-reason` 上
 * （在 / 不在），不落在这段正文上。
 */
function failureReasonOf(member: TeamMemberRow): string | undefined {
  return member.reason === undefined || member.reason === '' ? undefined : member.reason;
}

/**
 * 「跑在什么上」那一格。
 *
 * **产品名与成员名撞车时只写「本机」**：那一格答的是运行方式（本机命令行 / 远程服务 /
 * 内置），不是产品名——而成员名就叫 `Claude Code` 是实测里最常见的一种（用户按产品名
 * 给成员起名）。两格逐字相同时，第二遍不携带任何信息，只是把这一行挤窄
 * （`control/rules/ux-design-principles.md` §1.3）。脸上那枚品牌标志仍然说得出是哪一家。
 */
export function runtimeLabelOf(member: TeamMemberRow): string {
  const execution = member.execution;
  if (execution === undefined) {
    return '运行环境未记录';
  }
  if (execution.kind === 'topos') {
    return `${BRAND_NAME}内置`;
  }
  if (execution.kind === 'a2a') {
    return '远程服务';
  }
  const product = localAgentLabelOf(execution.provider);
  return product === rosterName(member.member) ? '本机' : `本机 · ${product}`;
}

export function runtimeIconOf(member: TeamMemberRow) {
  const execution = member.execution;
  const provider =
    execution?.kind === 'local-cli' ? agentProductProviderOf(execution.provider) : undefined;
  return provider === undefined ? undefined : <AgentProductIcon provider={provider} />;
}

/**
 * 领的是什么活，**一行**。
 *
 * 派活指令动辄几百字（实测那一段占满了整张卡），而它是**发给另一个进程的原始请求体**
 * ——按 `control/rules/ux-design-principles.md` §1.2 的例外条款属于证据层：默认不占篇幅、
 * 点开才有。这里取它的第一段非空文字当标题，剩下的由展开区原样摆出来。
 */
function headlineOf(assignment: string): string {
  return (
    assignment
      .split('\n')
      .find((line) => line.trim() !== '')
      ?.trim() ?? ''
  );
}

/**
 * 卡片下半截摆什么正文。
 *
 * 三条闸，顺序有讲究：
 *
 *  1. **与标题同文就不摆**——`preview` 在"起手了、既没进度也没结论"那一刻就是任务原文
 *     本身，而标题行已经摆着它的第一行。实测跑砸那一档正是这样：`member.status` 只带
 *     状态与原因、不带结论，屏幕上于是同一段字出现两遍。
 *  2. **收场之后摆 `task`**——那时它是结论（本插件折叠时覆盖的），是这张卡的产出。
 *     收场那一档**不看导轨**：结论与导轨并排，一个答"它得出了什么"，一个答"它凭什么"。
 *  3. **跑着时导轨在场就不摆**——那句进度已经被导轨说过了（`control/rules/ux-design-principles.md`
 *     §4.1）。导轨不在场（内置专家、还没有过程）时它是唯一那句，照摆。
 */
function bodyOf(member: TeamMemberRow, trailRows: number): string | undefined {
  const text = member.task.trim();
  if (text === '' || text === (member.workTitle ?? '').trim()) {
    return undefined;
  }
  if (member.status !== 'running') {
    return member.task;
  }
  return trailRows > 0 ? undefined : member.task;
}

/**
 * 执行导轨：按内容铺开，纵向滚动只归对话区，跟随最新一条也由对话区负责
 * （`topos-team-card-inline-flow`）。
 */
function Trail(props: {
  trail: readonly MemberTrailEntry[];
  running: boolean;
  omitted?: number | undefined;
}) {
  const { running, trail } = props;
  return (
    <div className={styles.trail} data-member-trail-rows={String(trail.length)}>
      {/*
       * 行由 `@topos/ui` 的 `ProcessSteps` 画：工具与思考是转录同一张过程卡，段落是同一种正文容器；
       * 收尾后封存的历史卡在回放里用的也是它。
       */}
      <ProcessSteps steps={trail} live={running} omitted={props.omitted} />
    </div>
  );
}

/** 领的是什么活：一行标题 + 点开的原文。**说不出就整格不摆**，不编一个标题。 */
function Assignment(props: { assignment: string; id: string }) {
  const [open, setOpen] = useState(false);
  const headline = headlineOf(props.assignment);
  const hasMore = props.assignment.trim() !== headline;
  return (
    <>
      <Button
        type="text"
        className={styles.taskLine ?? ''}
        data-member-task=""
        data-member-task-expanded={String(open && hasMore)}
        aria-expanded={hasMore ? open : undefined}
        disabled={!hasMore}
        onClick={() => {
          setOpen(!open);
        }}
      >
        {/*
         * **整行内容包在自己的一层里**（`control/rules/ux-design-principles.md` §4.5）：
         * 布局挂在这一层，不去写 `.taskLine > span` 那种赌 antd 内部结构的选择器
         * ——本仓两处栽在「antd 把 children 包在一层 span 里」上，实测 DOM 证伪。
         */}
        <span className={styles.taskInner ?? ''}>
          {hasMore ? (
            /*
             * **箭头不旋转，换字形**：旋转是运动、换形是状态，减少动态效果那一档下
             * 后者照样读得出（§3.3）。
             */
            <span className={styles.taskCaret ?? ''} aria-hidden="true">
              {open ? <CaretDown size={13} /> : <CaretRight size={13} />}
            </span>
          ) : null}
          <span className={styles.taskText ?? ''}>{headline}</span>
        </span>
      </Button>
      {open && hasMore ? (
        // 桌面壳整页禁选，而这段原文正是用户要抄进 issue 的那一份。
        <pre className={styles.assignment ?? ''} data-member-assignment={props.id} data-selectable>
          {props.assignment}
        </pre>
      ) : null}
    </>
  );
}

/**
 * 抬头那一行：**定高、永不收缩**。**整行就是折叠开关。**
 *
 * ## 为什么是整行，而不是行尾那一枚箭头
 *
 * 此前 `onClick` 只挂在行尾那枚 22px 的图标按钮上，其余部分是一段死的文字。实测
 * （Playwright 点在名字那一格上）：`data-member-collapsed` 由 `false` 到 `false`，
 * 一次都没翻。用户报的"点了展不开"就是这一格——**箭头本身一直是好的**，亮暗两档、
 * 引不引 `ui-material.css` 都翻得动，问题在于屏幕上看起来可点的是整行。
 *
 * 而这不是"多一个点击区域更方便"的锦上添花：转录里其余每一张可折叠的卡
 * （`ProcessShell.tsx` 的 `.head`）**都是整行 `role="button"`**，行尾同样摆一枚
 * 箭头。同一条转录里同一类东西两套交互，用户按先学会的那一套去点，什么都不会发生
 * （`control/rules/ux-design-principles.md` §4.2）。所以这里照 `ProcessShell` 抄：整行
 * `role="button"` + `tabIndex` + `aria-expanded` + Enter / 空格。
 *
 * 箭头随之退成**纯图形**（`aria-hidden`）：它不再是自己一个控件，只是把开合状态画出来
 * ——而且是**换字形不旋转**（§3.3：旋转是运动，换形是状态）。
 */
function MemberHead(props: {
  member: TeamMemberRow;
  project: string | undefined;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { member } = props;
  const role = roleAsideOf(member);
  return (
    <div
      role="button"
      tabIndex={0}
      className={styles.meta}
      data-member-meta=""
      data-member-toggle=""
      aria-expanded={!props.collapsed}
      onClick={props.onToggle}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          props.onToggle();
        }
      }}
    >
      <span className={styles.expertFace} aria-hidden="true">
        <AgentAvatar
          agent={member.expert}
          icon={seededIdentityOf(member.member, member.expert).icon}
          fallback={runtimeIconOf(member)}
          size={15}
          fill
        />
      </span>
      <span className={styles.expertName} data-roster-name="">
        {rosterName(member.member)}
      </span>
      {role === undefined ? null : (
        <span className={styles.expertRole} data-roster-expert="">
          {role}
        </span>
      )}
      {/*
       * **在哪个目录里干的。** 这一位跑在本机自己的进程里，它改的是那个目录下的文件——
       * 不说出来，用户看完这张卡仍然不知道刚才动了哪儿。拿不到就不摆（非本机执行、
       * 历史回放、宿主还没答上来都可能没有），不编一个。
       */}
      {props.project === undefined ? null : (
        <span className={styles.where} data-member-where={props.project}>
          <bdi>{props.project}</bdi>
        </span>
      )}
      <span className={styles.runtimeTag} data-member-runtime="">
        {runtimeLabelOf(member)}
      </span>
      {/*
       * 状态：一枚带圆点的胶囊（圆点由样式表画）。形状、文字、色各说一遍——
       * 色盲与暗色下立得住的是前两者（`control/rules/ux-design-principles.md` §2.2）。
       */}
      <span className={styles.topicTag} data-member-state-badge="">
        {processState(member.status)}
      </span>
      <span className={styles.collapseToggle} aria-hidden="true">
        {props.collapsed ? <CaretRight size={14} /> : <CaretDown size={14} />}
      </span>
    </div>
  );
}

function RunningBeam() {
  const beamRef = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState<{ width: number; height: number; radius: number }>();
  useEffect(() => {
    const card = beamRef.current?.parentElement;
    if (card === undefined || card === null || typeof ResizeObserver === 'undefined') {
      return;
    }
    const measure = () => {
      const rect = card.getBoundingClientRect();
      const radius = Number.parseFloat(getComputedStyle(card).borderTopLeftRadius) || 0;
      setSize({ width: rect.width, height: rect.height, radius });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(card);
    measure();
    return () => observer.disconnect();
  }, []);
  const geometry =
    size === undefined ? undefined : beamGeometryOf(size.width - 2, size.height - 2, size.radius);
  const rect =
    geometry === undefined ? null : (
      <rect
        x={1}
        y={1}
        width={Math.max(0, size!.width - 2)}
        height={Math.max(0, size!.height - 2)}
        rx={geometry.radius}
        fill="none"
      />
    );
  const head =
    geometry === undefined ? null : (
      <rect
        x={1}
        y={1}
        width={Math.max(0, size!.width - 2)}
        height={Math.max(0, size!.height - 2)}
        rx={geometry.radius}
        fill="none"
        strokeDasharray={`${geometry.dash} ${geometry.gap}`}
        style={{ '--beam-perimeter': `${geometry.perimeter}px` } as CSSProperties}
      />
    );
  return (
    <span ref={beamRef} className={styles.beam} data-member-flow="" aria-hidden="true">
      <svg className={styles.beamGlow} width="100%" height="100%" aria-hidden="true">
        {head}
      </svg>
      <svg className={styles.beamEdge} width="100%" height="100%" aria-hidden="true">
        {rect}
        {head}
      </svg>
    </span>
  );
}

export function TeamMemberCard(props: {
  member: TeamMemberRow;
  revealKey?: string | undefined;
  collapsed?: boolean | undefined;
  onCollapseChange?: ((id: string, collapsed: boolean) => void) | undefined;
}) {
  const { member } = props;
  /**
   * 这张卡收起来了没有。**缺省展开**——收起是用户的动作，不是替他做的决定。
   *
   * 收的是"它干了什么、得出了什么"，留的是"这是谁、他现在怎么样"（抬头那一行）。
   */
  const [localCollapsed, setCollapsed] = useState(false);
  const collapsed = props.collapsed ?? localCollapsed;
  const reason = failureReasonOf(member);
  const running = member.status === 'running';
  const trail = member.trail ?? [];
  const body = bodyOf(member, trail.length);
  return (
    <article
      data-reveal-key={props.revealKey}
      className={styles.expert}
      data-member-name={member.member}
      data-member-expert={member.expert}
      data-member-status={member.status}
      data-execution-kind={member.execution?.kind}
      data-execution-provider={
        member.execution?.kind === 'local-cli' ? member.execution.provider : undefined
      }
      data-member-collapsed={String(collapsed)}
      // 这张卡里画着这一位的执行导轨；转录顶层因此不会再有同一位成员的过程段（D10）。
      data-member-turn-merged={trail.length > 0 ? 'true' : undefined}
      data-tone={seededIdentityOf(member.member, member.expert).tone}
      // 活跃条目浮坞按这个属性把面板一行滚到它对应的转录行；挂在这一位成员自己的
      // 节点上，不是外层的团队卡——见 `openspec/changes/topos-active-dock/design.md` D4。
      data-dock-target={member.id}
      /*
       * 收场原因**原样挂在卡上**，空串照挂。上游没说这个键时 React 干脆不写这个属性
       * ——"这次没有原因"与"原因是一句空话"因此在 DOM 上也分得开。
       */
      data-fail-reason={member.reason}
    >
      {/*
       * **还在跑的那位：卡边上一圈「进行中」的描边，外加一小段紧贴亮头的辉光。**
       *
       * **两层，各答一件事**：`.beamEdge` 是那圈 2px 的语义色实边加沿实测周长移动的亮头
       * （"这张在跑" + "它还在动"），`.beamGlow` 是同一段亮头糊开一点、只在亮头那一段
       * 贴着边发光。上一版那三层里的内壁辉映与外溢白雾没有回来——**辉光是 2026-09-18
       * 用户看过实机之后明确要求加的一层**，半径、附着对象与外溢范围都与当初撤掉的那层
       * 雾不同，来龙去脉记在 `openspec/changes/topos-team-board-beam-rewrite/design.md` D7。
       *
       * 几何、亮度是怎么量出来的、以及"不喜欢动效的人看到什么"全在 CSS 里
       * （`.beam` 那一段），这里只放结构。**辉光排在实边前面**：后面的盖在前面上，
       * 那圈实边不该被自己的辉光糊掉。
       *
       * 属性名仍是 `data-member-flow`：它钉的是**"这一张还在跑"这个记号在不在**，
       * 与这层记号长什么样无关——换一次画法就换一次钩子名，用例守的东西会跟着漂。
       */}
      {running ? <RunningBeam /> : null}
      <MemberHead
        member={member}
        project={member.project}
        collapsed={collapsed}
        onToggle={() => {
          if (props.onCollapseChange === undefined) {
            setCollapsed(!collapsed);
          } else {
            props.onCollapseChange(member.id, !collapsed);
          }
        }}
      />
      {collapsed ? null : (
        <div className={styles.details ?? ''} data-member-details="">
          {(member.workTitle ?? '').trim() === '' ? null : (
            <Assignment assignment={member.workTitle ?? ''} id={member.id} />
          )}
          {/*
           * **跑砸 / 被叫停时那一句给人读的话，排在结论前面。** 与结论刻意分开：
           * 那一块是"它得出了什么"，这一块是"它为什么没走到底"。合起来之后，结论
           * 空着的失败（跑砸时 `summary` 按定义就是空的）就只剩一张写着「失败」的空卡。
           */}
          {reason === undefined ? null : (
            // 桌面壳整页禁选，这一句失败原因是用户去搜索、去贴进 issue 的那句原文。
            <p className={styles.reason} data-member-reason="" data-selectable>
              {reason}
            </p>
          )}
          {trail.length === 0 ? null : (
            <Trail trail={trail} running={running} omitted={member.trailOmitted} />
          )}
          {body === undefined || body.trim() === '' ? null : (
            /*
             * **结论是 markdown，不是纯文本。** 成员写回来的东西与子代理报告、助手正文
             * 是同一种：带标题、列表、行内代码。塞进一个 `<p>` 的结果是满屏 `**核心结论**`
             * 和裸着的反引号，而那恰恰是这张卡上唯一有信息量的部分。
             *
             * 桌面壳整页禁选，成员的结论正是这张卡存在的意义，得让用户抄得走。
             */
            <div className={styles.content} data-member-body="" data-selectable>
              <MarkdownBody text={body} live={running} />
            </div>
          )}
        </div>
      )}
    </article>
  );
}
