import { Button, Popover, Spin } from 'antd';
import { X } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import type {
  ContextUsage,
  ContextUsagePartKind,
} from '@/features/conversation/model/composer/context-usage.js';
import styles from '@/features/conversation/ui/composer/context-usage-popover.module.css';

const PART_LABELS: Readonly<Record<ContextUsagePartKind, string>> = {
  system: '系统提示词',
  conversation: '对话消息',
  tools: '工具定义与结果',
  injected: '注入的工作上下文',
};

function compactTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(tokens < 10_000_000 ? 1 : 0)}M`;
  }
  if (tokens < 1_000) {
    return String(Math.round(tokens));
  }
  return `${(tokens / 1_000).toFixed(tokens < 10_000 ? 1 : 0)}K`;
}

function usageRatio(usage: ContextUsage): number {
  return Math.min(usage.estimatedTokens / usage.limitTokens, 1);
}

function UsageRing(props: { ratio: number }) {
  const progress = Number((props.ratio * 100).toFixed(1));
  return (
    <svg
      className={styles.ring}
      viewBox="0 0 20 20"
      aria-hidden="true"
      data-context-usage-ring="true"
      data-progress={String(progress)}
    >
      <circle className={styles.ringTrack} cx="10" cy="10" r="8" pathLength="100" />
      <circle
        className={styles.ringProgress}
        cx="10"
        cy="10"
        r="8"
        pathLength="100"
        strokeDasharray={`${String(progress)} 100`}
      />
    </svg>
  );
}

function UsageContent(props: { usage: ContextUsage; onClose: () => void }) {
  const ratio = usageRatio(props.usage);
  return (
    <div className={styles.panel} data-context-usage-panel="true">
      <header className={styles.header}>
        <strong>上下文用量</strong>
        <Button
          type="text"
          aria-label="关闭上下文用量"
          icon={<X size={17} />}
          onClick={props.onClose}
        />
      </header>
      <div className={styles.summary}>
        <b>{(ratio * 100).toFixed(1)}%</b>
        <span>
          估算已使用 {compactTokens(props.usage.estimatedTokens)} /{' '}
          {compactTokens(props.usage.limitTokens)}
        </span>
      </div>
      <div className={styles.bar} aria-label={`上下文已使用 ${(ratio * 100).toFixed(1)}%`}>
        {props.usage.parts.map((part) => (
          <span
            key={part.kind}
            className={styles[part.kind]}
            style={{
              width: `${Math.min((part.estimatedTokens / props.usage.limitTokens) * 100, 100)}%`,
            }}
          />
        ))}
      </div>
      <div className={styles.parts}>
        {props.usage.parts
          .filter((part) => part.estimatedTokens > 0)
          .map((part) => (
            <div className={styles.part} data-context-usage-part={part.kind} key={part.kind}>
              <span className={`${styles.dot} ${styles[part.kind]}`} />
              <span>{PART_LABELS[part.kind]}</span>
              <small>约 {compactTokens(part.estimatedTokens)}</small>
            </div>
          ))}
      </div>
      <p className={styles.note}>
        {props.usage.limitSource === 'assumed'
          ? '当前模型未配置上下文窗口，分母采用保守假定值。'
          : '用量按发送给模型的内容估算，可能与端点分词结果略有差异。'}
        {props.usage.unsizedBlobs > 0
          ? ` 另有 ${props.usage.unsizedBlobs} 个附件无法计算完整大小。`
          : ''}
      </p>
    </div>
  );
}

export function ContextUsagePopover(props: {
  readonly load: (() => Promise<ContextUsage>) | undefined;
  /**
   * **"该重算了"的信号**，由上层给（今天是会话相位，见 `App.tsx`）。变了就重拉一次。
   *
   * 为什么不由这一层自己定时轮询：服务端那一问要读整份会话日志、再投影一遍
   * （`context-usage-rpc.ts`），按帧或按秒拉会把它变成一个持续的重活。什么时候值得
   * 重算是上层才知道的事——一轮跑完了，用量才真的变了。
   */
  readonly revision?: string | number | undefined;
}) {
  const load = props.load;
  const revision = props.revision;
  const [open, setOpen] = useState(false);
  const [usage, setUsage] = useState<ContextUsage>();
  const [error, setError] = useState('');
  const requestRef = useRef(0);
  /*
   * **换了会话才清空**，刷新不清。
   *
   * `load` 换一个身份就意味着换了一条会话（它由 `contextUsageLoader` 按会话造，
   * 而 `App.tsx` 那侧把它按 `[bridge, workspaceId, sessionId]` 记住了）。手上那份属于
   * 上一条会话，留着就是拿别人的数字冒充这一条的。
   *
   * 而 `revision` 变化只是"这条会话该重算了"：清空会让展开着的面板塌成一行「正在
   * 计算…」再撑回完整高度，Popover 跟着重新定位——用户看到的就是**抖动**。
   */
  useEffect(() => {
    setUsage(undefined);
    setError('');
  }, [load]);
  /**
   * 拉一次。**手上那份留着**，直到新的到达——清空会让展开着的面板塌成一行「正在
   * 计算…」再撑回完整高度，Popover 跟着重新定位，那正是用户报的抖动。
   *
   * **不看开没开。** 这里从前是 `if (!open) return`：关着的时候一次都不拉，于是按钮上
   * 那个环恒为 0——用户报的「进度不会增长」就是它。环是这个组件唯一常驻屏幕的部分，
   * 它要有数，就得在没打开的时候也拿得到数。
   */
  const refresh = useCallback(() => {
    if (load === undefined) {
      return;
    }
    const request = ++requestRef.current;
    void load().then(
      (next) => {
        if (requestRef.current === request) {
          setUsage(next);
          setError('');
        }
      },
      () => {
        if (requestRef.current === request) {
          setError('暂时无法读取上下文用量，请稍后重试。');
        }
      },
    );
  }, [load]);
  useEffect(refresh, [refresh, revision]);
  /*
   * **点开那一下也重取一次。**
   *
   * `open` 从上面那条依赖里摘掉是「关着也要有数」的必要动作，但它顺手拿走了**用户
   * 唯一能主动触发的重取时机**，而那条通路管着两件事：一轮跑到半截时点开，看到的是
   * 这一轮开始时的数（相位在一轮里只在几个点变，中间跑三十个工具调用它一动不动）；
   * 以及失败之后那句「请稍后重试」——关了再开不重取、点按钮也不重取的话，那句话是在
   * 骗人（`rules/user-facing-copy.md`：读完得知道下一步做什么）。
   *
   * **只在打开那一下拉**：关闭也拉是白拉。依赖只有 `open`，`refresh` 走 ref——把它
   * 列进依赖会让换会话时这里再多拉一次，而那一次上面已经拉过了。
   */
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    if (open) {
      refreshRef.current();
    }
  }, [open]);
  if (load === undefined) {
    return null;
  }
  let content: ReactNode;
  if (error !== '') {
    content = (
      <div className={styles.error} role="alert">
        {error}
      </div>
    );
  } else if (usage === undefined) {
    content = (
      <div className={styles.loading}>
        <Spin size="small" /> 正在计算上下文用量…
      </div>
    );
  } else {
    content = <UsageContent usage={usage} onClose={() => setOpen(false)} />;
  }
  const ratio = usage === undefined ? 0 : usageRatio(usage);
  const percent = (ratio * 100).toFixed(1);
  return (
    <Popover
      trigger="click"
      placement="topRight"
      open={open}
      onOpenChange={setOpen}
      content={content}
    >
      <Button
        type="text"
        htmlType="button"
        data-context-usage-trigger="true"
        aria-label={usage === undefined ? '查看上下文用量' : `查看上下文用量，已使用 ${percent}%`}
        title="查看上下文用量"
        icon={<UsageRing ratio={ratio} />}
      />
    </Popover>
  );
}
