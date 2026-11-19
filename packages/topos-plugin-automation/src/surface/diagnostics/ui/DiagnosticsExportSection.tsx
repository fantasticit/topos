import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import { Button } from '@topos/ui/controls.js';
import { DownloadSimple, FolderOpen } from '@phosphor-icons/react';
import { useState } from 'react';

import { cx } from '@topos/ui/shared/lib/cx.js';
import {
  byteSizeTextOf,
  type DiagnosticsExportView,
  type DiagnosticsSelectionView,
  type DiagnosticsTargetsView,
} from '../model/diagnostics-view.js';
import { DiagnosticsPickerModal } from './DiagnosticsPickerModal.js';
import styles from './diagnostics-center.module.css';

/** 那句「这份包里有什么」的说明。按钮用 `aria-describedby` 指着它，读屏才念得到。 */
const NOTICE_ID = 'diagnostics-export-notice';

/**
 * 诊断页里的**导出诊断信息**那一段。
 *
 * ## 它为什么存在
 *
 * 出问题时，判断"我改的那一下到底存进去没有""这次到底跑了什么"需要的是盘上那些
 * 原始字节——用户截图截不出来，口述也说不清。这一段把用户挑中的那些事实凑成一份
 * 文件，让他发得出来。
 *
 * ## 点「导出」先弹清单，不直接落盘
 *
 * 上一版是无条件全导：这台机器上每一条定时任务连同提示词正文一次性写进一个文件。
 * 用户要发的往往只是**其中一条**，而他没有任何办法只发那一条。挑选那一步在
 * `DiagnosticsPickerModal`，这一段只管**点它、以及导完之后说什么**。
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
 * ### 二、这份文件里有什么、有多大，导之前与导之后各说一次
 *
 * 之前那一句在挑选弹窗里（他有权在按下之前知道自己要发什么）；之后这一句多一个
 * **体积**——包里现在装着完整对话正文，一条跑了几百次的任务能让它涨到几百 MB，
 * 而"能不能发出去"是他自己要做的判断。
 *
 * ### 三、成败各占一档，且互斥
 *
 * 一次失败之后屏幕上不许还留着上一次的落点：那串路径指向的是一份**旧**文件，
 * 而用户会把它当成刚导的那一份发出来。
 */
export function DiagnosticsExportSection(props: {
  /** 拉可挑的清单。 */
  readonly onLoadTargets: () => Promise<DiagnosticsTargetsView>;
  readonly onExport: (selection: DiagnosticsSelectionView) => Promise<DiagnosticsExportView>;
  /** 打开落点所在的文件夹。**不给即不摆那颗钮**，与这一页其余"没有能力就别摆按钮"同规矩。 */
  readonly onReveal?: (() => Promise<void>) | undefined;
}) {
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const showProgress = useWaitIndicator(busy, undefined, 0);
  const longer = useWaitIndicator(busy, 10_000, 0);
  const [done, setDone] = useState<DiagnosticsExportView | null>(null);
  const [error, setError] = useState('');

  const run = (selection: DiagnosticsSelectionView): void => {
    setPicking(false);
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
    void props.onExport(selection).then(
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
    <section className={cx(styles.section)} data-diagnostics-export-section="">
      {/*
       * **不叫「任务诊断信息」。** 侧栏里那批对话在产品里就叫「任务」，而这一段旁边
       * 就是「定时任务」——一个词指两样东西是错的（`DiagnosticsPickerModal` 的文件头
       * 立的就是这条）。而且它比事实还窄：这里导的是定时任务**与**对话两组。
       */}
      <h3 className={cx(styles.heading)}>诊断信息导出</h3>
      {/*
       * **这句说明排在按钮之前**，不是排版偏好：它告诉用户接下来要挑什么、挑完的
       * 文件里会有什么。摆在按钮后面时，视觉用户一眼能看到，但键盘与读屏用户 Tab 到
       * 「导出」并按下时还没听到这句话。
       */}
      <p className={cx(styles.hint)} id={NOTICE_ID}>
        选择要导出的定时任务与对话，导出它们的配置原文、每一次运行的完整过程与运行环境信息，用于排查未按预期执行的问题。包中还会附上一张清单，逐条列出所选内容里失败的工具调用及其错误信息。
        文件中包含所选内容的提示词与对话正文，请在确认可以共享后再发送给他人。
      </p>
      <div>
        <Button
          size="small"
          icon={<DownloadSimple size={13} />}
          aria-busy={busy}
          aria-disabled={busy}
          aria-describedby={NOTICE_ID}
          data-diagnostics-export=""
          onClick={() => {
            if (!busy) {
              setPicking(true);
            }
          }}
        >
          导出
        </Button>
      </div>
      <DiagnosticsPickerModal
        open={picking}
        onLoad={props.onLoadTargets}
        onConfirm={run}
        onClose={() => {
          setPicking(false);
        }}
      />
      {busy && showProgress ? (
        <p className={cx(styles.hint)} role="status">
          {longer ? '导出耗时比平时更长，仍在准备诊断文件。' : '正在准备诊断文件。'}
        </p>
      ) : null}
      {error === '' ? null : (
        // 诊断页存在的理由就是产出一段能贴进 bug 报告的文字，得让人抄得走。
        <p
          className={cx(styles.error)}
          data-diagnostics-export-error=""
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
 * 三个计数与体积摆在路径旁边：一份「0 条」的包与一份导错了位置的包，在屏幕上原本
 * 长得一模一样，而收到文件的人要等打开之后才发现里面是空的。体积那一格另有用处
 * ——几百 MB 的附件发不发得出去，只有用户自己知道。
 */
function ExportResult(props: {
  readonly done: DiagnosticsExportView;
  readonly onReveal?: (() => Promise<void>) | undefined;
}) {
  const [failed, setFailed] = useState('');
  const size = byteSizeTextOf(props.done.bytes);
  return (
    <div className={cx(styles.section)} data-diagnostics-export-done="">
      <p className={cx(styles.hint)} data-diagnostics-export-path="" data-selectable role="status">
        已导出 {props.done.taskCount} 个定时任务、{props.done.sessionCount} 段对话、
        {props.done.runCount} 条运行记录{size === '' ? '' : `（${size}）`}：{props.done.path}
      </p>
      {props.onReveal === undefined ? null : (
        <div>
          <Button
            size="small"
            icon={<FolderOpen size={13} />}
            data-diagnostics-export-reveal=""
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
          data-diagnostics-reveal-error=""
          data-selectable
          role="alert"
        >
          {failed}
        </p>
      )}
    </div>
  );
}
