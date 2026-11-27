import { Tag, Typography } from 'antd';
import { ChevronDown as CaretDown } from '../../icons.js';
import { useState, type ReactNode } from 'react';

import { cx } from '../lib/cx.js';
import styles from './process-card.module.css';

/**
 * 过程卡片的**外壳**：一行可点的折叠头 + 一段带左侧竖线的正文。
 *
 * 没有边框也没有底色——转录里一屏能有十几条过程，每条都套一个描边方块，
 * 视觉噪音会盖过内容本身。折叠头用 `Button type="text"`（antd 的无框按钮），
 * 因此 hover、focus 环、禁用态都跟着主题走，不必在这里自己画一套。
 *
 * 折叠状态**每张卡各自一份**（`useState` 在实例里），不是一个全局开关——
 * 收起一张不该顺手收起别人的。
 *
 * 用户没点过时跟着 `defaultOpen` 走（跑着的展开、干完的收起），点过之后
 * 用户说了算：正读着的东西不该因为后台跑完了就自己合上。
 */
export function ProcessShell(props: {
  defaultOpen: boolean;
  title: string;
  icon: ReactNode;
  state?: string | undefined;
  /**
   * 标题旁边的一枚标签：**这一行是哪一类事**。
   *
   * 派生运行此前和一次普通工具调用长得完全一样——一行灰字加一个箭头，没有任何东西
   * 说得出"这是派出去的一个 agent 在替我干活"。而那正是用户最需要分辨的一类过程：
   * 它跑在别处、有自己的预算、拿回来的是一份结论而不是中间过程。
   *
   * 与标题分开而不是拼进标题：`data-process-title` 是回退逻辑的判据（专家名 →
   * 任务描述 → 标识），装饰混进去，那条链就断了。
   */
  tag?: string | undefined;
  /**
   * 这次调用**对什么下手**，一行，摆在标题右边。
   *
   * 与标题分开的理由同 `tag`：`data-process-title` 是回退逻辑的判据，拼进去那条链就断了。
   * 而没有它时一屏卡片长得一模一样——三条「派出专家」，谁也不知道派的是谁。
   */
  summary?: string | undefined;
  attrs?: Record<string, string | undefined>;
  /**
   * 正文不缩进、不画左侧竖线：卡已经画在独立卡面上（`surface: 'card'`），正文与插件界面里同一类
   * 实时卡一样贴着卡面内边距排，竖线由正文自己的块（例如过程步骤）画。
   */
  flush?: boolean | undefined;
  children: ReactNode;
  /**
   * **折叠区之外**的插槽：等着人操作的东西放这里（权限审批、向用户提问）。
   *
   * 详情是记录，收起来正是收起的意思；而这些是等人点的——一起藏掉，用户就点不到
   * 那个按钮了，界面上只剩一个收起的标题，没有任何东西说得出「这里有件事等着你」。
   *
   * 仍然放在卡片**内部**：它记的是"这件事挂在这个工具上"，挪到卡片外面就只剩一条
   * `data-request-for` 属性在说明归属了。
   */
  pinned?: ReactNode;
  /**
   * 折叠区里**到底有没有东西**。由调用方给——它才知道。
   *
   * 不能在这里靠 `children` 是不是空来推：传进来的永远是 React 元素（甚至是
   * 一个含 `undefined` 的数组），它只是**渲染出** `null`，而元素本身不是空的。
   * 那样推出来的结论恒为"可展开"，于是没有输出的工具照样摆一个点开是空的箭头。
   */
  expandable?: boolean | undefined;
}) {
  const [picked, setPicked] = useState<boolean | null>(null);
  /*
   * **没东西可展开就不摆展开箭头。**
   *
   * 有些工具从头到尾不发一个字：只改状态的插件工具这类不发 `tool.progress`，而
   * `tool.finished` 按协议**不带输出**（结果落在会话日志的 `tool.result` 里，
   * 不上帧流）。给它一个箭头，用户点开是空的，再点一次还是空的——一个骗人的
   * 交互比没有交互糟。标题与状态本身就是这张卡要说的全部。
   */
  const expandable = props.expandable !== false;
  const open = expandable && (picked ?? props.defaultOpen);
  /*
   * 图标必须是折叠头的**独立 flex 项**。
   *
   * 若把图标、标题、箭头塞进一个 Fragment 再整块交给 antd `Button`，
   * `spaceChildren` 会给 Fragment 再包一层 span。`.head` 上的 `gap` 只作用在
   * 那一层外包上，图标和字之间就没有统一间距；Lucide SVG 还按文字基线对齐，
   * 看起来比汉字高一截。图标走 `icon` 槽（不可展开时自己仍是头的第一个子节点），
   * 标题等作为并列子节点，flex `gap` 才能管到。
   */
  const icon = (
    <span className={styles.icon} data-process-icon="" aria-hidden="true">
      {props.icon}
    </span>
  );
  const title = (
    <span className={styles.title} data-process-title={props.title}>
      {props.title}
    </span>
  );
  const summary =
    props.summary === undefined || props.summary === '' ? null : (
      <span className={styles.summary} data-process-summary={props.summary}>
        {props.summary}
      </span>
    );
  const tag =
    props.tag === undefined ? null : (
      <Tag variant="filled" className={styles.taskTag ?? ''} data-process-tag={props.tag}>
        {props.tag}
      </Tag>
    );
  const state =
    props.state === undefined ? null : (
      <Typography.Text type="secondary" className={styles.state ?? ''}>
        {props.state}
      </Typography.Text>
    );
  const chevron = expandable ? (
    <CaretDown size={14} className={cx(styles.chevron, open ? styles.chevronOpen : undefined)} />
  ) : null;
  return (
    <div className={styles.card} data-process-open={String(open)} {...props.attrs}>
      {expandable ? (
        <div
          role="button"
          tabIndex={0}
          className={styles.head ?? ''}
          data-process-toggle=""
          aria-expanded={open}
          onClick={() => {
            setPicked(!open);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              setPicked(!open);
            }
          }}
        >
          {icon}
          {title}
          {summary}
          {tag}
          {state}
          {chevron}
        </div>
      ) : (
        // 不可展开时也不该长成一个按钮：那是在邀请一次不会发生的交互。
        <div className={styles.head} data-process-static="">
          {icon}
          {title}
          {summary}
          {tag}
          {state}
        </div>
      )}
      {open ? (
        <div
          className={cx(styles.content, props.flush === true ? styles.contentFlush : undefined)}
          data-process-content=""
        >
          {props.children}
        </div>
      ) : null}
      {props.pinned}
    </div>
  );
}
