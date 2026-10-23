import { Cloud, Robot, Sparkle, Terminal } from '@phosphor-icons/react';
import { AgentAvatar, useAgentAvatar } from '@topos/ui/agent.js';
import { initialsFallback, initialsOf } from '@topos/ui/shared/ui/AgentAvatar.js';
import type { LocalAgentProvider } from '../agent-profile.js';

import {
  agentProductProviderOf,
  AgentProductIcon,
  type AgentProductProvider,
} from './AgentProductIcon.js';
import styles from './collaboration-pane.module.css';

export type AgentTone = 'lead' | 'claude' | 'codex' | 'remote' | 'default';

/**
 * **实现搬到 `@topos/ui` 了**（`AgentAvatar.tsx`），这里只是原名转出去。
 *
 * 搬的理由写在那一处：同一位 Agent 的兜底脸要在三个包里画，而召唤目录与 `/` 清单
 * 在 `@topos/ui` 那一侧——插件包这一份它引不动。两份实现对同一个名字取出不同的字
 * 时没有任何一处会报错，屏幕上的现象正是这一版要修的「两屏两张脸」。
 *
 * 转出而不是让 `AvatarField` 直接去引上游：那一格的语义是"这一位的脸"，它该跟着
 * 本包这一组身份件走；换来源是另一件事，不该混在这一刀里。
 */
export { initialsOf };

export function toneOf(name: string, runtime?: string): AgentTone {
  const lower = name.toLowerCase();
  if (runtime === 'topos' || lower.includes('协调')) {
    return 'lead';
  }
  if (lower.includes('claude')) {
    return 'claude';
  }
  if (lower.includes('codex')) {
    return 'codex';
  }
  if (runtime === 'a2a') {
    return 'remote';
  }
  return 'default';
}

function runtimeIconOf(runtime?: string) {
  if (runtime === 'a2a') {
    return Cloud;
  }
  if (runtime === 'local-cli') {
    return Terminal;
  }
  return Robot;
}

/**
 * **本机命令行那几家一律用自己的品牌标志。**
 *
 * 它们是真实存在的产品，用户按标志认它们，比按首字母缩写（`CL` / `CO`）或一枚通用的
 * 终端图标快得多——后两种在一列里还彼此长得一样，图标于是不承担任何区分。
 *
 * **不垫 tone 底色**：品牌标志自带颜色，再垫一层语义色就是两层色抢同一处。这与输入框
 * `@` 菜单里那张执行 Agent 表、以及外部 Agent 配置页是同一条规矩。
 *
 * **槽用的是 `.agentBadge` 本身，品牌那份差异挂在 `data-face` 上。**
 *
 * 它此前是一个自成一格的 `.brandFace` 类，尺寸抄了 `.agentBadge` 一遍。抄得对的那一刻
 * 是对的，但槽的尺寸不是只写在一处——头像成堆出现的地方还会把它改小、给它一圈与卡片
 * 同色的分隔环：`.memberDots .agentBadge` 把槽压到 27px，`.teamAvatars .agentBadge`
 * 补一圈 2px 的环。两条都按 `.agentBadge` 选，于是品牌那一枚一条都没吃到——实测
 * 群聊头顶那一排里它是 34px 的裸槽，邻居是 27px 带环的槽，差 7px 且不参与相互压叠。
 *
 * 判据是：**槽属于"一位 agent 的脸"这件事，不属于"这张脸是不是品牌标志"。** 同一个类
 * 只能有一个，后来的人再加一处堆叠上下文时也不会漏掉品牌那一支——漏不掉，因为没有
 * 第二个类可漏。
 */
function BrandFace(props: {
  readonly provider: AgentProductProvider;
  readonly className?: string | undefined;
  readonly size?: number | undefined;
}) {
  return (
    <span className={props.className ?? styles.agentBadge} data-face="brand" aria-hidden="true">
      <AgentProductIcon
        provider={props.provider}
        {...(props.size === undefined ? {} : { size: props.size })}
      />
    </span>
  );
}

/**
 * 这一位画不画得出品牌标志。
 *
 * **受支持的运行时有四家，有标志的只有三家**：Antigravity CLI 的标志本仓没有可分发的
 * 资源。没有标志的那一家落回下面那枚按名字取色的槽——那本来就是"没有公认的脸"时的
 * 形态，而不是一处缺陷。拿别家的标志去顶才是缺陷：用户会当场认错产品。
 */
function brandOf(provider: LocalAgentProvider | undefined): AgentProductProvider | undefined {
  return provider === undefined ? undefined : agentProductProviderOf(provider);
}

export function AgentBadge(props: {
  readonly name: string;
  readonly runtime?: string | undefined;
  readonly icon?: boolean | undefined;
  readonly provider?: LocalAgentProvider | undefined;
}) {
  const tone = toneOf(props.name, props.runtime);
  const brand = brandOf(props.provider);
  if (brand !== undefined) {
    return <BrandFace provider={brand} />;
  }
  if (props.icon) {
    const Icon = runtimeIconOf(props.runtime);
    return (
      <span className={styles.runtimeIcon} data-tone={tone} aria-hidden="true">
        <Icon size={15} />
      </span>
    );
  }
  return (
    <span className={styles.agentBadge} data-tone={tone} aria-hidden="true">
      {tone === 'lead' ? <Sparkle size={15} /> : initialsOf(props.name)}
    </span>
  );
}

export function AgentFace(props: {
  readonly id: string;
  readonly name: string;
  readonly runtime?: string | undefined;
  readonly provider?: LocalAgentProvider | undefined;
  /**
   * 换一档尺寸用的槽位与图形边长。**只换外观，三档判定一个字不变**——详情弹窗头上
   * 那张脸此前是这套判定的第三份独立实现，于是目录行退到字母、弹窗头退到通用图标，
   * 同一位 Agent 在相隔一次点击的两屏上两张脸（`topos-agent-identity` D8）。
   */
  readonly className?: string | undefined;
  readonly size?: number | undefined;
}) {
  const slot = props.className ?? styles.agentBadge;
  const sized = props.size === undefined ? {} : { size: props.size };
  /*
   * **三档，不是两档：自设头像 → 品牌标志 → 名字首字。**
   *
   * 中间那一档当初是这么定的：那张脸曾经挂在 `AgentAvatar` 的 `fallback` 上、按标识
   * 确定性产出且**永远存在**，于是品牌标志一次都轮不到——屏幕上一位跑本机 Claude Code
   * 的 Agent 顶着一张与它毫无关系的脸，而同一个产品在配置页、在 `@` 菜单里都是自己的
   * 标志。那条裁决对第三档仍然成立，一个字不改：**品牌仍旧排在兜底之前。**
   *
   * **但用户自己传上来的那一张不是生成的**（`topos-agent-identity` D8）：它是这一位的
   * 身份，而"跑在哪个运行时"另有徽标在说。判据是 `useAgentAvatar` 有没有查到声明过的
   * 头像——它对没声明的那些回 `undefined`，正好把"自己传的"与"按标识生成的"分开。
   *
   * 这一判定**必须住在这里**：它此前补在目录行那一处，于是小队成员串与群聊头顶那一排
   * 仍旧画品牌标志，同一位 Agent 在两屏上两张脸。
   */
  const declared = useAgentAvatar(props.id);
  if (declared !== undefined) {
    return (
      <span
        className={slot}
        data-face="avatar"
        data-tone={toneOf(props.name, props.runtime)}
        aria-hidden
      >
        <AgentAvatar avatar={declared} icon="bot" fill {...sized} />
      </span>
    );
  }
  const brand = brandOf(props.provider);
  if (brand !== undefined) {
    return <BrandFace provider={brand} className={slot} {...sized} />;
  }
  /*
   * **三档都挂 `data-face`，属性名一致、由值说明处在哪一档。**
   * 只给其中一档挂，等于给某个状态摆一处别人没有的标记——`control/rules/ux-design-principles.md`
   * 那条「状态判据只有一处且不只靠颜色」说的就是它，而它也真被目录卡那条守卫当场拦下过。
   *
   * **这一档画的是名字的首字，不是一枚通用图标**（`topos-agent-identity` D5）。
   * `AgentAvatar` 的缺省退化是 `AgentIcon`，而表单那一格（`AvatarField`）画的一直是
   * 首字——同一位 Agent 于是在两屏上两张脸，何况一排长得一样的通用图标本来就认不出
   * 谁是谁。初稿 `ux-03-summon-catalog.png` 画的就是字母。
   *
   * **改的是调用点的 `fallback`，不是 `AgentAvatar` 的缺省。** 那个组件是全仓共用的：
   * 转录里的工具行、文件行、技能行也走它，而那几处的兜底本来就该是一枚说明"这是哪一类
   * 事"的图标——把缺省换成字母，等于让一行 `执行命令` 顶着一个「执」字。
   * 只有"画的是一个人"的那些行才传字母。
   */
  return (
    <span
      className={slot}
      data-face="letter"
      data-tone={toneOf(props.name, props.runtime)}
      aria-hidden
    >
      <AgentAvatar
        agent={props.id}
        icon="bot"
        fallback={initialsFallback(props.name)}
        fill
        {...sized}
      />
    </span>
  );
}
