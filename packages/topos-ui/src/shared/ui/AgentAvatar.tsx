import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import type { AgentIconKey } from '../lib/agent-identity.js';
import type { AvatarSource } from '../lib/avatar-source.js';
import { cachedAvatar, loadAvatar, type AvatarRef } from '../lib/avatar-source.js';
import { cx } from '../lib/cx.js';
import { AgentIcon } from './AgentIcon.js';
import styles from './agent-avatar.module.css';

/**
 * **一位 agent 的脸：有头像就画头像，没有就画兜底图标。**
 *
 * ## 为什么这一处用 context，而全包别处都不用
 *
 * 本包此前一个 `createContext` 都没有——数据一律由组合根往下递。这一处是例外，
 * 而例外的理由不是"省事"：
 *
 * 头像要出现的地方是**叶子**——目录卡、详情弹窗、转录里每一条子代理行、活动面板里
 * 每一条成员行、输入框下方那枚芯片。它们各自被四五层容器喂着，而那些容器与"取一张
 * 图"这件事**毫无关系**。把 `source` 一路递到叶子，等于让五条渲染链每一层都多一个
 * 它不使用、也没有理由知道的参数——漏接一层的现象是那一处永远画兜底图标，而没有
 * 任何一处会报错。
 *
 * 判据是：**递下去的东西如果沿途没有一层消费它，它就不该走 props。**
 *
 * ## 不接 provider 是一个正常形态，不是缺陷
 *
 * 缺省值是"没有加载器"，此时一律画兜底图标。用例、以及任何还没接上宿主的渲染路径
 * 因此照常工作——**这与"这个包没有头像"走的是同一条降级**，屏幕上不会多出一个
 * 加载失败的破图。
 */
interface AvatarWiring {
  readonly source?: AvatarSource | undefined;
  /**
   * agent 名 → 那一位的头像引用。**运行期那三处唯一的落点**。
   *
   * 转录里的子代理行、团队成员行、活动面板的行，手里只有一个专家名（`GuiRow.expert`，
   * 来自事件），既没有包 id 也没有相对路径。这张表由 `avatarsByAgentOf` 从召唤目录
   * 派生，与那份目录同源——不另存一份，两份必然漂移。
   */
  readonly avatars?: ReadonlyMap<string, AvatarRef> | undefined;
}

/**
 * 一个名字取出来的那一两个字。**没设头像时的那张脸就是它。**
 *
 * ## 为什么这条算法住在 `@topos/ui`，而不是各包各写一份
 *
 * 同一位 Agent 的脸出现在三个包里：表单那一格（`@topos/plugin-team` 的 `AvatarField`）、
 * 目录行与小队成员串（同包的 `AgentFace`）、召唤目录与 `/` 清单（`@topos/ui` 与
 * `@topos/app`）。抄成两份之后，两份对「后端架构师」取出来的字可以不一样，而屏幕上
 * 不会有任何一处报错——用户看到的是同一位在两屏上两张脸，也正是这一版要修的那个缺陷。
 *
 * **拉丁字母优先取两个、其余取一个**：`CL` 认得出是个缩写，`后` 认得出是个名字的头；
 * 反过来（中文取两个）在 24–28px 的槽里挤成一团，拉丁取一个则把 `Claude` 与 `Codex`
 * 压成同一个 `C`——而那正是 `rules/ux-design-principles.md` §2.2 点名的
 * 「用首字母 + 底色区分两个同名对象等于只靠颜色」。
 */
export function initialsOf(name: string): string {
  const latin = name.match(/[A-Za-z0-9]/gu)?.join('') ?? '';
  if (latin.length >= 2) {
    return latin.slice(0, 2).toUpperCase();
  }
  return name.slice(0, 1).toUpperCase();
}

/**
 * 交给 {@link AgentAvatar} 的 `fallback` 那一格的字母；**一个字都取不出时回
 * `undefined`**，于是那一格照常退回兜底图标。
 *
 * 回空串是不行的：`props.fallback ?? <AgentIcon …>` 只挡 `null` 与 `undefined`，
 * 空串会原样占住那一格——屏幕上是一块什么都没有的色块，而"名字是空的"与"这个包没有
 * 头像"从此分不开。
 */
export function initialsFallback(name: string | undefined): string | undefined {
  const letters = initialsOf(name ?? '');
  return letters === '' ? undefined : letters;
}

const EMPTY: AvatarWiring = Object.freeze({});

const AvatarLoader = createContext<AvatarWiring>(EMPTY);

/**
 * 把宿主与那张表接给这棵树里的头像。**provider 自己不持有任何状态**：缓存是模块级的
 * （`avatar-source.ts`），因此重挂载不会让已取到的图重取。
 */
export function AgentAvatarProvider(props: AvatarWiring & { children: ReactNode }) {
  const { source, avatars } = props;
  const wiring = useMemo(() => ({ source, avatars }), [source, avatars]);
  return <AvatarLoader.Provider value={wiring}>{props.children}</AvatarLoader.Provider>;
}

/**
 * 按 agent 名查那一位的头像引用；表里没有、或压根没接 provider 时回 `undefined`。
 *
 * **不在这里回退到"按包 id 猜一条路径"**：猜出来的引用会去取一张可能不存在的图，
 * 而"这一位没有头像"与"猜错了包"从此在屏幕上分不开——两者都是一枚兜底图标。
 */
export function useAgentAvatar(agent: string | undefined): AvatarRef | undefined {
  const { avatars } = useContext(AvatarLoader);
  return agent === undefined ? undefined : avatars?.get(agent);
}

/**
 * 这一张头像的 `data:` URL；没有、没接上、或取不到都回 `undefined`。
 *
 * **先同步读一次缓存**（`cachedAvatar`），再决定要不要发请求：同一张图在一屏里可能
 * 出现十几次，每一处都先闪一下兜底图标再换成图，是肉眼看得见的抖动。
 */
export function useAvatarUrl(ref: AvatarRef | undefined): string | undefined {
  const { source } = useContext(AvatarLoader);
  const [url, setUrl] = useState<string | undefined>(() =>
    ref === undefined ? undefined : cachedAvatar(ref),
  );
  const id = ref?.id;
  const path = ref?.path;
  useEffect(() => {
    if (source === undefined || id === undefined || path === undefined) {
      setUrl(undefined);
      return;
    }
    let live = true;
    setUrl(cachedAvatar({ id, path }));
    void loadAvatar(source, { id, path }).then((found) => {
      if (live) {
        setUrl(found ?? undefined);
      }
    });
    return () => {
      live = false;
    };
  }, [source, id, path]);
  return url;
}

/**
 * 一张头像或一枚兜底图标。**两条路占同一块地方**——否则一屏里有头像的和没头像的
 * 两行会错开，而那看起来像是排版坏了。
 *
 * `alt` 走空串加 `aria-hidden`：这张脸旁边永远跟着那一位的名字（卡片、行、芯片三处
 * 都是），读屏再念一遍图片说明就是把同一个名字念两遍。
 */
export function AgentAvatar(props: {
  /** 显式的头像引用（目录卡、详情弹窗那两处手里就有它）。 */
  avatar?: AvatarRef | undefined;
  /**
   * 按 agent 名去查（运行期那三处手里只有它）。**`avatar` 优先**——显式给的那一份
   * 是这一处自己算出来的，比一张全局表更贴近它要画的东西。
   */
  agent?: string | undefined;
  /** 没有头像时画哪一枚。**必填**：兜底不是可选项。 */
  icon: AgentIconKey;
  /** 已知运行环境可以提供产品级兜底；资产头像仍拥有更高优先级。 */
  fallback?: ReactNode | undefined;
  /**
   * **占满外面那个身份章，而不是在它里面画一个小方块。**
   *
   * 六个渲染点里有五个把这枚脸放进一个**已经定好尺寸**的容器（`.cardAvatar` 40px、
   * `.detailAvatar` 48px、名单与 `/` 清单那两个 24–28px、活动挂件 24px），那些容器
   * 自带淡色底与圆角——它们本来是给一枚**图标**准备的衬底。一张头像照 `size` 画进去，
   * 屏幕上就是一张 18px 的小图浮在一块 40px 的淡紫方块中间。
   *
   * 开着这一格时图片走 `100%` 并 `border-radius: inherit`：**形状随容器**，
   * 那块衬底被整个盖住。兜底图标那一支不受影响——它本来就该是"衬底里的一枚图标"。
   *
   * 不开（`SummonChip` 与转录卡那两处，图片直接落在按钮／行里，外面没有定好尺寸的盒）
   * 时仍按 `size` 见方画。
   */
  fill?: boolean;
  size?: number;
}) {
  const byAgent = useAgentAvatar(props.agent);
  const url = useAvatarUrl(props.avatar ?? byAgent);
  const size = props.size ?? 18;
  if (url === undefined) {
    return (
      <span
        className={styles.face}
        {...(props.fill === true ? {} : { style: { width: size, height: size } })}
        data-agent-avatar="icon"
      >
        {props.fallback ?? <AgentIcon icon={props.icon} size={size} />}
      </span>
    );
  }
  return (
    <img
      className={cx(styles.image, props.fill === true && styles.imageFill)}
      {...(props.fill === true ? {} : { style: { width: size, height: size } })}
      src={url}
      alt=""
      aria-hidden="true"
      data-agent-avatar="image"
    />
  );
}
