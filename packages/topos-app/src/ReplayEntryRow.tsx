import { useMemo, useState } from 'react';
import { Button } from 'antd';
import { CircleCheck, CircleDashed, CircleX } from 'lucide-react';

import type { ReplayEntry, ReplayToolCall } from '@topos/core/observability';

import { MentionText } from './MentionText.js';
import { usePresentationRevision } from './ui-extensions.js';
import {
  replayEntryBodyOf,
  replayEntryHasBody,
  replayEntryViewOf,
  toolErrorLabelOf,
  toolInputViewOf,
  toolOutcomeLabelOf,
  type ReplayBodyView,
} from './session-replay-view.js';
import styles from './session-replay.module.css';

/**
 * 回放里的一条条目，外加挂在它下面的工具调用。
 *
 * ## 三个码一个都不进正文
 *
 * `kind` / `outcome` / `code` 全部换成中文（`session-replay-view.ts` 的措辞表），
 * 码只留在 `data-*` 上给机器读。上一轮正是为「英文码拼进中文句子」返工的——
 * 「没主的工具结果 · Write · error · write-failed」这一行里，用户能看懂的字一个都没有。
 *
 * ## 两种失配都要看得见
 *
 * **调了没结果**（`outcome` 缺席）与**配不上调用的结果**（单独成一条 `orphan-tool-result`）
 * 是排障时最要紧的两种形态。前者说明运行被掐在了那一步，后者说明日志对不上。
 * 把它们折进"出错"那一档，"这次运行死在哪儿"就再也读不出来了，而屏幕上毫无破绽。
 */
export function ReplayEntryRow(props: { entry: ReplayEntry }) {
  const revision = usePresentationRevision();
  const view = replayEntryViewOf(props.entry);
  const [open, setOpen] = useState(false);
  /*
   * **截断推迟到真的展开那一刻**，与工具入参同一条：一次回放里几十条提示词，
   * 整页渲染时把每一条都切一遍是白烧，而多数时候没人点开。
   */
  const body = useMemo(() => {
    void revision;
    return open ? replayEntryBodyOf(props.entry) : undefined;
  }, [open, props.entry, revision]);
  return (
    <div className={styles.entry} data-replay-entry="" data-kind={view.kind} data-seq={view.seq}>
      <div className={styles.entryHead}>
        <span className={styles.seq}>#{view.seq}</span>
        <span className={styles.kind}>{view.label}</span>
        {/*
         * **提及要画成芯片，不能摆原始语法。**
         *
         * 用户在输入框里 `@` 出来的东西，落进日志的是 `@file{uploads/image.png|image.png}`
         * 这样的**序列化形式**——转录那一侧一直用 `MentionText` 把它还原成芯片，
         * 而这一页漏接了，于是同一句话在两个页面上长得完全不同：一边是一枚写着
         * `image.png` 的芯片，一边是一串大括号加竖线的语法。
         *
         * **不给 `onOpenFile`**：这一行在诊断页上，点开一份文件不是它的活；
         * 不给的话芯片就只是芯片（`MentionChip` 那时连 `role="button"` 都不加），
         * 也就不会在一行摘要里造出一个按下去什么都不发生的按钮。
         */}
        <span className={styles.detail}>
          <MentionText text={view.detail} />
        </span>
        {replayEntryHasBody(props.entry) ? (
          <Button
            type="text"
            size="small"
            className={styles.bodyToggle ?? ''}
            aria-expanded={open}
            data-replay-body={String(view.seq)}
            onClick={() => {
              setOpen(!open);
            }}
          >
            {open ? '收起正文' : '展开正文'}
          </Button>
        ) : null}
      </div>
      {body === undefined ? null : <EntryBody body={body} />}
      {view.toolCalls.length === 0 ? null : (
        <div className={styles.calls}>
          {view.toolCalls.map((call) => (
            <ReplayToolRow key={call.callId} call={call} />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 展开之后那一段正文。
 *
 * **截过就明说，并说清截掉了多少**——与工具入参那一侧一字不差的理由：偷偷截断的
 * 下场是用户以为自己读到了全部，而他点开这一条正是为了读全部。
 */
function EntryBody(props: { body: ReplayBodyView }) {
  const body = props.body;
  return (
    <>
      {/* 回放页存在的意义就是把当时的正文找回来，得让人抄得走。 */}
      <pre
        className={styles.bodyText}
        data-replay-body-text=""
        data-body-chars={String(body.chars)}
        data-body-truncated={String(body.truncated)}
        data-selectable
      >
        {body.text}
      </pre>
      {body.truncated ? (
        <p className={styles.bodyNote} data-replay-body-note="">
          这段正文共 {body.chars.toLocaleString('en-US')} 字，仅显示前{' '}
          {body.text.length.toLocaleString('en-US')} 字。
        </p>
      ) : null}
    </>
  );
}

/**
 * 一次工具调用。
 *
 * 结果那一档**同时换图标形状**，不只换颜色：色觉障碍的用户靠图形也读得出三态
 * （与三项探测、失败分组同一条）。
 */
function ReplayToolRow(props: { call: ReplayToolCall }) {
  const call = props.call;
  const [open, setOpen] = useState(false);
  const outcome = call.outcome ?? 'pending';
  const codeLabel = toolErrorLabelOf(call.code);
  /*
   * **序列化推迟到真的展开那一刻**。入参是原样带出来的，一次 `Write` 调用能有上百 KB；
   * 整页渲染时把每一次调用都 `JSON.stringify` 一遍是白烧几 MB，而多数时候没人点开。
   */
  const input = useMemo(() => (open ? toolInputViewOf(call) : undefined), [open, call]);
  const expandable = call.input !== undefined || call.malformedInput !== undefined;
  return (
    <div
      className={styles.call}
      data-replay-tool=""
      data-name={call.name}
      data-outcome={outcome}
      /* 码只到这里为止：屏幕上摆的是 `codeLabel` 那句中文。 */
      {...(call.code === undefined ? {} : { 'data-tool-code': call.code })}
    >
      <div className={styles.callHead}>
        <span className={styles.callIcon} aria-hidden="true">
          {outcomeIconOf(call.outcome)}
        </span>
        <span className={styles.callName}>{call.name}</span>
        <span className={styles.callNote}>{toolOutcomeLabelOf(call.outcome)}</span>
        {/*
         * 认不出的码退回一句「认不出的错误码」，原值只进 `title` 与 `data-tool-code`
         * ——它是跳回日志现场的线索，但不该以英文形式出现在一句中文里。
         */}
        {codeLabel === undefined ? null : (
          <span className={styles.callNote} title={call.code}>
            {codeLabel}
          </span>
        )}
        {call.outputChars === undefined ? null : (
          <span className={styles.callNote}>{call.outputChars.toLocaleString('en-US')} 字</span>
        )}
        {expandable ? (
          <Button
            type="text"
            size="small"
            className={styles.inputToggle ?? ''}
            aria-expanded={open}
            data-replay-input={call.callId}
            onClick={() => {
              setOpen(!open);
            }}
          >
            {open ? '收起入参' : '展开入参'}
          </Button>
        ) : null}
      </div>
      {input === undefined ? null : (
        <>
          {/* 排障时要照着这段入参去复现，得让人抄得走。 */}
          <pre
            className={styles.inputBody}
            data-replay-input-body=""
            data-input-chars={String(input.chars)}
            data-input-truncated={String(input.truncated)}
            data-input-malformed={String(input.malformed)}
            data-selectable
          >
            {input.text}
          </pre>
          {/*
           * **截过就明说，并说清截掉了多少。** 偷偷截断的下场是用户以为自己读到了
           * 全部，而排障恰恰要看被截掉的那一半在不在。
           */}
          {input.truncated ? (
            <p className={styles.inputNote}>
              这份入参共 {input.chars.toLocaleString('en-US')} 字，仅显示前{' '}
              {input.text.length.toLocaleString('en-US')} 字。
            </p>
          ) : null}
          {input.malformed ? (
            <p className={styles.inputNote}>
              这是模型原样输出、未能解析成结构化入参的内容，通常也是本次调用没有结果的原因。
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

/** 三态各一个形状。**缺席是第三态**：调了没等到结果，与"跑完了并且报错"不是一回事。 */
function outcomeIconOf(outcome: ReplayToolCall['outcome']) {
  if (outcome === undefined) {
    return <CircleDashed size={13} />;
  }
  return outcome === 'ok' ? <CircleCheck size={13} /> : <CircleX size={13} />;
}
