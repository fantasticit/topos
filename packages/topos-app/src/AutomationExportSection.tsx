import { useState } from 'react';
import { Button } from 'antd';
import { Download, FolderOpen } from 'lucide-react';

import type { AutomationExportView } from './automation-view.js';
import { cx } from './cx.js';
import styles from './diagnostics-center.module.css';

/**
 * 诊断页里的**导出定时任务诊断信息**那一段。
 *
 * ## 它为什么存在
 *
 * 定时任务出问题时，判断"我改的那一下到底存进去没有"需要的是盘上那份文档的原始字节
 * 与它的最后保存时刻——用户截图截不出来，口述也说不清。这一段把那些事实凑成一份文件，
 * 让他发得出来。
 *
 * ## 三条形状上的决定
 *
 * ### 一、路径原样摆出来，而且要选得中
 *
 * 用户下一步要做的事是"去那个位置把文件取出来发给我"，而他手上唯一能拿来找的就是
 * 这串路径。只说一句"已导出"，等于让他自己去猜。旁边那颗「打开所在位置」是给鼠标
 * 准备的近路，**不是替代**——远程协助、纯键盘、以及文件管理器起不来的机器上，
 * 那串能选中复制的文字才是唯一的出路。
 *
 * ### 二、这份文件里有什么，导之前就说清
 *
 * 它带着任务的提示词正文。用户要把它发给别人，**发之前有权知道自己在发什么**——
 * 说在导出之后就晚了。
 *
 * ### 三、成败各占一档，且互斥
 *
 * 一次失败之后屏幕上不许还留着上一次的落点：那串路径指向的是一份**旧**文件，
 * 而用户会把它当成刚导的那一份发出来。
 */
/** 那句「含提示词正文」的说明。按钮用 `aria-describedby` 指着它，读屏才念得到。 */
const NOTICE_ID = 'automation-export-notice';

export function AutomationExportSection(props: {
  readonly onExport: () => Promise<AutomationExportView>;
  /** 打开落点所在的文件夹。**不给即不摆那颗钮**，与这一页其余"没有能力就别摆按钮"同规矩。 */
  readonly onReveal?: (() => Promise<void>) | undefined;
}) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<AutomationExportView | null>(null);
  const [error, setError] = useState('');

  const run = (): void => {
    setBusy(true);
    setError('');
    /*
     * **上一次的落点在这一刻就撤掉，不等结果。这一行担着两件事。**
     *
     * 一是屏幕上不许同时出现"按钮在转圈"与一串指向**旧文件**的路径——用户刚点过
     * 导出，正是最容易马上去复制那串路径的时刻，他会把旧的那份发出来。
     *
     * 二是它让下面那一段**整个卸载再重建**，于是 `ExportResult` 里那条「打开所在位置
     * 失败」的红字不会跨过一次成功的导出活下来（那是组件内 state，同一位置复用实例时
     * 不会自己清掉）。曾经为第二件事另加过一个 `key={done.path}`，而变异检验证明它
     * 杀不死——有这一行在，`done` 永远不会从一个落点直接变成另一个落点。一道没有用例
     * 守得住的防御留着只会让人以为它在起作用。
     */
    setDone(null);
    void props.onExport().then(
      (next) => {
        setDone(next);
        setBusy(false);
      },
      (reason: unknown) => {
        // 失败压过上一次的成功：那串旧路径留在屏幕上会被当成刚导出的那一份。
        setDone(null);
        setError(reason instanceof Error ? reason.message : String(reason));
        setBusy(false);
      },
    );
  };

  return (
    <section className={cx(styles.section)} data-automation-export-section="">
      <h3 className={cx(styles.heading)}>定时任务诊断信息</h3>
      {/*
       * **这句说明排在按钮之前**，不是排版偏好：它告诉用户这份文件里有任务的提示词
       * 正文，而他要把它发给别人——发之前有权知道自己在发什么。摆在按钮后面时，
       * 视觉用户一眼能看到，但键盘与读屏用户 Tab 到「导出」并按下时还没听到这句话。
       */}
      <p className={cx(styles.hint)} id={NOTICE_ID}>
        导出这台设备上全部定时任务的配置原文、运行记录与运行环境信息，用于排查定时任务未按预期执行的问题。
        文件中包含各任务的提示词内容，请在确认可以共享后再发送给他人。
      </p>
      <div>
        <Button
          size="small"
          icon={<Download size={13} />}
          loading={busy}
          aria-describedby={NOTICE_ID}
          data-automation-export=""
          onClick={run}
        >
          导出
        </Button>
      </div>
      {error === '' ? null : (
        // 诊断页存在的理由就是产出一段能贴进 bug 报告的文字，得让人抄得走。
        <p
          className={cx(styles.error)}
          data-automation-export-error=""
          data-selectable
          role="alert"
        >
          导出未能完成：{error}
        </p>
      )}
      {done === null ? null : <ExportResult done={done} {...revealProps(props.onReveal)} />}
    </section>
  );
}

/** 不给就整颗钮不摆——点了没反应比没有那颗钮糟得多。 */
function revealProps(onReveal: (() => Promise<void>) | undefined): {
  onReveal?: () => Promise<void>;
} {
  return onReveal === undefined ? {} : { onReveal };
}

/**
 * 导完之后那一条。
 *
 * 两个计数摆在路径旁边：一份「0 条任务」的包与一份导错了位置的包，在屏幕上原本
 * 长得一模一样，而收到文件的人要等打开之后才发现里面是空的。
 */
function ExportResult(props: {
  readonly done: AutomationExportView;
  readonly onReveal?: (() => Promise<void>) | undefined;
}) {
  const [failed, setFailed] = useState('');
  return (
    <div className={cx(styles.section)} data-automation-export-done="">
      <p className={cx(styles.hint)} data-automation-export-path="" data-selectable role="status">
        已导出 {props.done.taskCount} 个定时任务、{props.done.runCount} 条运行记录：
        {props.done.path}
      </p>
      {props.onReveal === undefined ? null : (
        <div>
          <Button
            size="small"
            icon={<FolderOpen size={13} />}
            data-automation-export-reveal=""
            onClick={() => {
              setFailed('');
              void props.onReveal?.().catch((reason: unknown) => {
                setFailed(reason instanceof Error ? reason.message : String(reason));
              });
            }}
          >
            打开所在位置
          </Button>
        </div>
      )}
      {failed === '' ? null : (
        /*
         * **打不开不等于没导出。** 这一条与上面那句是两件事：文件确实在那儿，
         * 只是这台机器上没法替他把文件夹打开——路径仍然摆在上面，他自己去得了。
         */
        <p
          className={cx(styles.error)}
          data-automation-reveal-error=""
          data-selectable
          role="alert"
        >
          {failed}
        </p>
      )}
    </div>
  );
}
