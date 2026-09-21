/**
 * 活动面板底部的「后台进程」一节。
 *
 * ## 一个组件，两处挂
 *
 * 活动面板有两种形态（通用形态 `GenericDock` 与团队形态 `TeamActivityPanel`），
 * 由 `ActiveDock` 那个接缝**二选一**渲染。两处挂的是**这一个组件**，不是各写一份——
 * 各写一份的后果不是报错，是其中一份哪天被改好了而另一份没有，而那正是这个仓库
 * 反复踩的形态（`dock-shell.ts` 的文件头记着上一次）。
 *
 * 两种形态互斥，所以「同一份内容同一时刻只出现一次」这条自动成立。
 *
 * ## 它自己不算任何东西
 *
 * 摆哪几条、什么顺序、哪几条能停，全由 `background-processes.ts` 的纯函数算完
 * （用例主战场）。这份文件只做三件事：**把视图模型摆出来、收敛确认与失败两格交互
 * 状态、把「停止」转成一次调用**。
 *
 * ## 为什么确认是就地长出的一块，不是浮层
 *
 * 停止**没有撤销路径**（进程杀掉就没了），所以它必须有显式的一步，且那一步要说清
 * 代价。就地长出而不是浮层，是为了守住「锚点不动」：被点的那一行全程钉在原地，
 * 确认从它下沿长出、收回同一条边，眼睛不必在收起之后重新找它。
 *
 * **同时只开一条**：点第二条时第一条自动收起——否则一屏上会出现两句都在问"确定吗"
 * 的话，而用户分不清自己刚才点的是哪一条。
 */
import { Button } from 'antd';
import { useState } from 'react';

import type {
  BackgroundProcessItem,
  BackgroundProcessView,
} from '@/features/conversation/model/activity/background-processes.js';
import styles from '@/features/conversation/ui/activity/background-processes.module.css';
import { noticeToneOf } from '@/shared/lib/agent-identity.js';

/**
 * 这一节的抬头。**「后台进程」是产品词不是内部标识**：它说的是「这台机器上由这次
 * 任务起起来、还活着的那些程序」，而用户在别处（命令工具的卡片上）见到的也是这个词。
 */
const SECTION_HEADING = '后台进程';

/**
 * 确认句。**代价写在里面**，因为这个动作没有撤销：说"确定要停止吗"等于把判断推给
 * 一个不知道会发生什么的人。
 */
const CONFIRM_QUESTION =
  '停止这个后台进程？它与它派生出的子进程会被立即终止，未写完的输出会丢失，且无法恢复。';

/**
 * 停不掉时那句话的**第一段与第三段**。中间那段是外部原因的原文，由 `failureOf` 夹进去。
 *
 * 第三段指的是界面上真实存在的两个动作：这一行的「停止」还在（可以再点一次），
 * 以及「设置 → 诊断」那一页（层级写全，`sandbox-remedy.ts` 那条样板）。
 */
const FAILURE_LEAD = '未能停止这个后台进程。后台服务没有答复本次请求：';
const FAILURE_NEXT = '请再点一次「停止」；若仍未成功，可在「设置 → 诊断」中查看后台服务状态。';

/**
 * 外部原因的原文。**不翻译、不改写**（`rules/user-facing-copy.md`：改写会失真），
 * 也不拿它冒充产品自己的措辞——它在屏幕上另起一行、另一档字体，与上下两句分得开。
 *
 * 连原文都没有时退成一句实话，而不是编一个原因出来。
 */
function reasonTextOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.trim() === '' ? '（后台服务没有给出原因）' : text;
}

/**
 * 一行。
 *
 * 状态的三重表达（`rules/ux-design-principles.md` §2.2）：**圆点的形状**（实心 =
 * 还在跑 / 空心 = 已经收场）、**状态词**、**色调**。三处读的是同一个值（`item.running`
 * 与 `item.status` 都由派生层从同一个字段算出），因此不可能出现"点是绿的、词写着已停止"。
 *
 * **命令原样摆**，等宽字体、至多两行；完整原文进 `title`，那是长命令唯一的出路。
 * `title` 里放的仍然是命令本身——它不是内部标识，而是用户要看的东西。
 */
function ProcessRow(props: {
  item: BackgroundProcessItem;
  confirming: boolean;
  failure?: string | undefined;
  onAskStop: () => void;
  onCancelStop: () => void;
  onConfirmStop: () => void;
}) {
  const item = props.item;
  return (
    <li
      className={styles.row ?? ''}
      data-background-process=""
      data-tone={item.tone}
      data-settled={item.running ? undefined : ''}
    >
      <div className={styles.rowHead ?? ''}>
        <span
          className={styles.dot ?? ''}
          data-running={item.running ? '' : undefined}
          aria-hidden="true"
        />
        <span className={styles.command ?? ''} data-background-command="" title={item.command}>
          {item.command}
        </span>
      </div>
      <div className={styles.rowFoot ?? ''}>
        <span className={styles.state ?? ''} data-background-state="">
          {item.statusLabel}
          {item.exitCode === undefined ? null : ` · 退出码 ${String(item.exitCode)}`}
        </span>
        {item.elapsedText === undefined ? null : (
          <span className={styles.elapsed ?? ''} data-background-elapsed="">
            {item.elapsedText}
          </span>
        )}
        {item.running ? (
          <Button
            type="text"
            size="small"
            className={styles.stopButton ?? ''}
            data-background-stop=""
            aria-label={`停止后台进程：${item.command}`}
            onClick={props.onAskStop}
          >
            停止
          </Button>
        ) : null}
      </div>
      {item.reason === undefined ? null : (
        <span className={styles.reason ?? ''} data-background-reason="">
          {item.reason}
        </span>
      )}
      {props.confirming ? (
        <div className={styles.confirm ?? ''} data-background-confirm="">
          <span>{CONFIRM_QUESTION}</span>
          <div className={styles.confirmActions ?? ''}>
            {/*
             * **「取消」摆在前面并且先获焦点**：这是一个没有撤销路径的动作，
             * 键盘上一路 Tab 过来第一个够到的应该是那条退路。
             */}
            <Button
              size="small"
              data-background-confirm-cancel=""
              autoFocus
              onClick={props.onCancelStop}
            >
              取消
            </Button>
            <Button
              size="small"
              danger
              data-background-confirm-stop=""
              onClick={props.onConfirmStop}
            >
              停止
            </Button>
          </div>
        </div>
      ) : null}
      {props.failure === undefined ? null : (
        <div
          className={styles.failure ?? ''}
          data-background-failure=""
          data-tone={noticeToneOf('warn')}
        >
          <span>{FAILURE_LEAD}</span>
          <span className={styles.failureReason ?? ''} data-background-failure-reason="">
            {props.failure}
          </span>
          <span>{FAILURE_NEXT}</span>
        </div>
      )}
    </li>
  );
}

export function BackgroundProcessList(props: {
  view: BackgroundProcessView;
  /** 停一条。**失败要抛**——这里靠它来决定摆不摆那条三段式的话。 */
  onStop: (processId: string) => Promise<void>;
}) {
  const view = props.view;
  /** 正在问"确定吗"的那一条。**同时只有一条**（见文件头）。 */
  const [confirming, setConfirming] = useState<string | null>(null);
  /** 上一次停不掉的那一条与它的原文。成功、换一条、重新确认时都清掉。 */
  const [failure, setFailure] = useState<{ id: string; reason: string } | null>(null);

  if (view.items.length === 0) {
    /*
     * **一条都没有就整节不渲染**，不摆「暂无」——与通用面板「没活儿就不摆」逐字同一条
     * 裁决。一屏「后台进程 0」既不指导任何下一步，又占着对话区的位置。
     */
    return null;
  }

  const askStop = (id: string): void => {
    setConfirming(id);
    setFailure(null);
  };

  const confirmStop = (id: string): void => {
    setConfirming(null);
    props.onStop(id).then(
      () => setFailure(null),
      (error: unknown) => setFailure({ id, reason: reasonTextOf(error) }),
    );
  };

  return (
    <section
      className={styles.section ?? ''}
      data-background-section=""
      aria-label={SECTION_HEADING}
    >
      <div className={styles.head ?? ''}>
        <span className={styles.heading ?? ''} data-background-heading="">
          {SECTION_HEADING}
        </span>
        {view.runningCount === 0 ? null : (
          <span className={styles.count ?? ''} data-background-running-count={view.runningCount}>
            {view.runningCount} 个运行中
          </span>
        )}
      </div>
      <ul className={styles.list ?? ''}>
        {view.items.map((item) => (
          <ProcessRow
            key={item.id}
            item={item}
            confirming={confirming === item.id}
            {...(failure?.id === item.id ? { failure: failure.reason } : {})}
            onAskStop={() => askStop(item.id)}
            onCancelStop={() => setConfirming(null)}
            onConfirmStop={() => confirmStop(item.id)}
          />
        ))}
      </ul>
      {view.hiddenSettled === 0 ? null : (
        /*
         * **省略了要说省了多少**（`rules/ux-design-principles.md` §5.2）：静悄悄少显示
         * 是不可接受的，用户会以为东西丢了。这一句不指路——已结束的那几条没有"去哪儿
         * 看全部"的入口，而指向一个不存在的动作比少说一句更糟。
         */
        <span className={styles.more ?? ''} data-background-hidden={view.hiddenSettled}>
          另有 {view.hiddenSettled} 条已结束
        </span>
      )}
    </section>
  );
}
