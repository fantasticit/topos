/**
 * 应答面板：审批与提问（tasks 4.2）。
 *
 * 这是整个 TUI 里**唯一接受按键**的地方，也是唯一一块"运行正卡在它上面"的内容。
 * 三条取舍写在这里，因为它们都是被具体故障逼出来的：
 *
 *  1. **组件不持有结局。** 按键只往上抛一个答案，结局是应答送出之后由事件流带回来的。
 *     组件自己记一份"我已经批了"，就会出现界面说已批、运行仍在等的错位。
 *  2. **三个可按的结局各占一个键，且没有默认键。** 回车不代表允许——审批面板上
 *     一个"顺手回车"的默认动作，等于把边界交给肌肉记忆。
 *  3. **不自绘光标、不做行编辑。** 自由输入只支持追加与退格：终端里的完整行编辑
 *     （光标移动、选区、历史）是另一个量级的工程，而它对"回答一个问题"没有增量价值。
 *
 * **ink 6 没有 `usePaste`**（为支持 Node 20 从 7 降下来的代价）。多行文本因此靠
 * `useInput` 自己分辨：一次回调里拿到多于一个字符，那就是粘贴而不是敲键——
 * 敲键一次只来一个。这条判据对"回车"尤其要紧：粘贴进来的换行必须进正文，
 * 而单独敲下的回车必须是提交。
 */
import { Box, Text, useInput } from 'ink';
import { useState } from 'react';
import type { ReactElement } from 'react';

import {
  BOUNDARY_LABELS,
  ENFORCED_BY_LABELS,
  PROMPT_BADGE,
  PROMPT_BADGES,
  badgeSymbol,
} from './theme.js';
import type {
  ApprovalPromptView,
  BoundaryView,
  FrozenPrompt,
  InputPromptView,
  PromptAnswer,
  PromptView,
} from './types.js';

interface AsciiProps {
  readonly ascii: boolean;
}

/** 审批的三个键位。**没有默认键**，回车在审批面板上不做任何事。 */
export const APPROVAL_KEYS = { allow: 'a', reject: 'd', cancel: 'q' } as const;

/** 自由输入的字符上限。一次回答不是一份文档。 */
export const ANSWER_LIMIT = 4_000;

// ── 呈现 ──────────────────────────────────────────────────────────────────

/**
 * 边界事实一行。结构化字段各归各位，**不拼成一句自由文本**。
 *
 * **整行是一个 `<Text>`，字段是它的嵌套子节点，而不是 flex 行里的兄弟 `<Text>`。**
 * 这条不是排版偏好，是被真端点上的第一次真实审批当场打出来的：越界路径动辄
 * 五六十个字符，工作区根还要再来一串，几个兄弟 `<Text>` 在一行里各自收缩、
 * 各自内部折行，画出来的是几列平行的碎字——
 *
 * ```
 * !需要确 写入工作 /tmp/topos-live-out-17867189 [读 (/private/tmp/…/allow/files) 策略
 *  认：   之外    14941/marker.txt                                                判定
 * ```
 *
 * 字段一个不少，可人读不出来"哪个工具越了哪条边界"，而那正是审批面板唯一的用途。
 * 嵌套进同一个 `<Text>` 之后它是一段连续文本，按终端宽度整体折行。
 */
function BoundaryLine({ boundary }: { readonly boundary: BoundaryView }): ReactElement {
  return (
    <Text>
      <Text>{BOUNDARY_LABELS[boundary.kind]}</Text>
      <Text> {boundary.subject}</Text>
      {boundary.access === undefined ? null : (
        <Text dimColor> [{boundary.access === 'write' ? '写' : '读'}]</Text>
      )}
      {boundary.detail === undefined ? null : <Text dimColor> ({boundary.detail})</Text>}
      {boundary.enforcedBy === undefined ? null : (
        <Text dimColor> {ENFORCED_BY_LABELS[boundary.enforcedBy]}</Text>
      )}
    </Text>
  );
}

function ApprovalBody({
  body,
  ascii,
}: AsciiProps & { readonly body: ApprovalPromptView }): ReactElement {
  return (
    <Box flexDirection="column">
      <Text>
        <Text color={PROMPT_BADGE.color}>
          {badgeSymbol(PROMPT_BADGE, ascii)} {PROMPT_BADGE.label}：
        </Text>
        <BoundaryLine boundary={body.boundary} />
      </Text>
      {body.toolName === undefined ? null : <Text dimColor> 来自工具 {body.toolName}</Text>}
      {body.action === undefined ? null : <Text> 本次操作：{body.action}</Text>}
      {body.command === undefined || body.command === body.boundary.subject ? null : (
        <Text>{body.command}</Text>
      )}
      {body.target === undefined ? null : <Text dimColor> 目标：{body.target}</Text>}
      {body.approvalMode === undefined ? null : (
        <Text dimColor>
          {'  '}审批模式：{body.approvalMode}（{body.approvalModeSource ?? '来源未提供'}）
        </Text>
      )}
      {(body.candidates ?? []).length === 0 ? (
        <Text dimColor>
          {'  '}[{APPROVAL_KEYS.allow}] 本次允许 [{APPROVAL_KEYS.reject}] 拒绝 [
          {APPROVAL_KEYS.cancel}] 中止
        </Text>
      ) : (
        <>
          {(body.candidates ?? []).map((candidate) => (
            <Text key={candidate.id} dimColor>
              {' '}
              [{candidate.key}] {candidate.label}
              {candidate.target === undefined ? '' : ` · ${candidate.target}`}
              {candidate.scope === 'workspace' ? ' · 包含后台任务' : ''}
              {candidate.scope === 'session' ? ' · 仅本次任务' : ''}
            </Text>
          ))}
          <Text dimColor> [{APPROVAL_KEYS.cancel}] 取消</Text>
        </>
      )}
    </Box>
  );
}

function InputBody({
  body,
  draft,
  ascii,
}: AsciiProps & { readonly body: InputPromptView; readonly draft: string }): ReactElement {
  return (
    <Box flexDirection="column">
      {/* 同 `BoundaryLine`：徽标与问题嵌在同一个 `<Text>` 里整体折行，
          而不是两个兄弟节点各自收缩成两列。 */}
      <Text>
        <Text color={PROMPT_BADGE.color}>{badgeSymbol(PROMPT_BADGE, ascii)} </Text>
        <Text>{body.question}</Text>
      </Text>
      {body.url === undefined ? null : <Text>{`  ${body.url}`}</Text>}
      {body.choices.map((choice, index) => (
        <Text key={choice.id} dimColor>
          {'  '}[{body.allowCustom ? `:${index + 1}` : index + 1}] {choice.label}
        </Text>
      ))}
      {body.choices.length > 0 && !body.allowCustom && !body.multiple ? null : (
        <Text>
          {'  '}&gt; {draft}
        </Text>
      )}
      <Text dimColor>
        {'  '}
        {inputHintOf(body)}
        ，Esc 取消
        {body.multiline ? '；多行内容请粘贴' : ''}
      </Text>
    </Box>
  );
}

function inputHintOf(body: InputPromptView): string {
  if (body.multiple) {
    return '输入序号并以逗号分隔，回车提交';
  }
  if (body.allowCustom) {
    return '输入内容并回车，或输入 :序号选择';
  }
  return body.choices.length > 0 ? '按序号选择' : '回车提交';
}

/** 纯呈现的面板。状态从外面给，测试可以直接构造一个草稿态。 */
export function PromptPanel({
  prompt,
  draft,
  ascii,
}: AsciiProps & { readonly prompt: PromptView; readonly draft: string }): ReactElement {
  return prompt.body.kind === 'approval' ? (
    <ApprovalBody body={prompt.body} ascii={ascii} />
  ) : (
    <InputBody body={prompt.body} draft={draft} ascii={ascii} />
  );
}

/** 已有结局的一条。**结局的措辞必须区分"被否决"与"没人可问"**（见 theme.ts）。 */
export function FrozenPromptRow({
  prompt,
  ascii,
}: AsciiProps & { readonly prompt: FrozenPrompt }): ReactElement {
  const badge = PROMPT_BADGES[prompt.outcome];
  const subject =
    prompt.body.kind === 'approval' ? prompt.body.boundary.subject : prompt.body.question;
  return (
    <Text>
      <Text color={badge.color}>{badgeSymbol(badge, ascii)} </Text>
      <Text>{subject}</Text>
      <Text color={badge.color}> {badge.label}</Text>
      {prompt.detail === undefined ? null : <Text dimColor> {prompt.detail}</Text>}
    </Text>
  );
}

// ── 按键 ──────────────────────────────────────────────────────────────────

function approvalAnswer(input: string): PromptAnswer | undefined {
  if (input === APPROVAL_KEYS.allow) {
    return { kind: 'approval', choice: 'allow' };
  }
  if (input === APPROVAL_KEYS.reject) {
    return { kind: 'approval', choice: 'reject' };
  }
  if (input === APPROVAL_KEYS.cancel) {
    return { kind: 'approval', choice: 'cancel' };
  }
  return undefined;
}

function governedApprovalAnswer(body: ApprovalPromptView, input: string): PromptAnswer | undefined {
  if (input === APPROVAL_KEYS.cancel) {
    return { kind: 'approval', choice: 'cancel' };
  }
  const candidate = body.candidates?.find((one) => one.key === input);
  return candidate === undefined
    ? undefined
    : { kind: 'approval', choice: candidate.choice, candidateId: candidate.id };
}

const CANCELLED: PromptAnswer = {
  kind: 'input',
  outcome: 'cancelled',
  value: undefined,
  choiceId: undefined,
};

function choiceAnswer(body: InputPromptView, input: string): PromptAnswer | undefined {
  const index = Number.parseInt(input, 10) - 1;
  const choice = Number.isNaN(index) ? undefined : body.choices[index];
  if (choice === undefined) {
    return undefined;
  }
  return { kind: 'input', outcome: 'answered', value: choice.label, choiceId: choice.id };
}

interface KeyFacts {
  readonly escape: boolean;
  readonly return: boolean;
  readonly backspace: boolean;
  readonly delete: boolean;
}

export interface PromptKeyResult {
  /** 有答案就是"这道题结了"。 */
  readonly answer?: PromptAnswer;
  /** 自由输入的新草稿。缺省表示草稿没变。 */
  readonly draft?: string;
}

/**
 * 一次按键（或一次粘贴）落到当前面板上的结果。
 *
 * 抽成纯函数而不是写在 `useInput` 回调里：键位映射是本模块**唯一有分支的逻辑**，
 * 而钩子里的逻辑只能靠渲染整棵树来测。
 */
export function applyPromptKey(
  prompt: PromptView,
  draft: string,
  input: string,
  key: KeyFacts,
): PromptKeyResult {
  if (key.escape) {
    return {
      answer: prompt.body.kind === 'approval' ? { kind: 'approval', choice: 'cancel' } : CANCELLED,
    };
  }
  if (prompt.body.kind === 'approval') {
    const answer =
      (prompt.body.candidates ?? []).length === 0
        ? approvalAnswer(input)
        : governedApprovalAnswer(prompt.body, input);
    return answer === undefined ? {} : { answer };
  }
  if (prompt.body.choices.length > 0) {
    if (prompt.body.multiple) {
      if (key.return && input.length <= 1) {
        const answer = multipleChoiceAnswer(prompt.body, draft);
        return answer === undefined ? {} : { answer };
      }
      return freeTextKey(prompt.body, draft, input, key);
    }
    if (prompt.body.allowCustom) {
      const answer = key.return ? customChoiceAnswer(prompt.body, draft) : undefined;
      return answer === undefined ? freeTextKey(prompt.body, draft, input, key) : { answer };
    }
    const answer = choiceAnswer(prompt.body, input);
    return answer === undefined ? {} : { answer };
  }
  return freeTextKey(prompt.body, draft, input, key);
}

function multipleChoiceAnswer(body: InputPromptView, draft: string): PromptAnswer | undefined {
  const rawIndexes = draft
    .split(/[,，\s]+/u)
    .map((item) => item.trim())
    .filter(Boolean);
  if (rawIndexes.length === 0) {
    return undefined;
  }
  const indexes = rawIndexes.map((item) => Number(item) - 1);
  if (indexes.some((index) => !Number.isInteger(index) || body.choices[index] === undefined)) {
    return undefined;
  }
  const choices = [...new Set(indexes)].map((index) => body.choices[index]!);
  return {
    kind: 'input',
    outcome: 'answered',
    value: choices.map((choice) => choice.label).join('、'),
    choiceId: undefined,
    choiceIds: choices.map((choice) => choice.id),
  };
}

function customChoiceAnswer(body: InputPromptView, draft: string): PromptAnswer | undefined {
  const matched = /^:(\d+)$/u.exec(draft);
  if (matched === null) {
    return undefined;
  }
  return choiceAnswer(body, matched[1] ?? '');
}

/**
 * 自由输入的按键。
 *
 * **粘贴与敲键靠长度分辨**（ink 6 没有 `usePaste`）：一次回调里来了多于一个字符，
 * 那必然是粘贴——键盘一次只产生一个。于是粘贴进来的换行进正文，
 * 单独敲下的回车才是提交。
 */
function freeTextKey(
  body: InputPromptView,
  draft: string,
  input: string,
  key: KeyFacts,
): PromptKeyResult {
  const pasted = input.length > 1;
  if (key.return && !pasted) {
    const value = draft === '' ? body.defaultValue : draft;
    return {
      answer: { kind: 'input', outcome: 'answered', value: value ?? '', choiceId: undefined },
    };
  }
  if ((key.backspace || key.delete) && !pasted) {
    return { draft: draft.slice(0, -1) };
  }
  if (input === '') {
    return {};
  }
  const text = pasted ? input.replace(/\r\n?/g, '\n') : input;
  return { draft: `${draft}${text}`.slice(0, ANSWER_LIMIT) };
}

export interface ActivePromptProps extends AsciiProps {
  readonly prompt: PromptView;
  /** 送出一个答案。**组件不记结局**，界面上的变化来自随后到达的事件。 */
  readonly onAnswer: (id: string, answer: PromptAnswer) => void;
}

/** 接上按键的面板。命令层在交互模式下渲染的就是它。 */
export function ActivePromptPanel(props: ActivePromptProps): ReactElement {
  const [draft, setDraft] = useState('');

  useInput((input, key) => {
    const result = applyPromptKey(props.prompt, draft, input, key);
    if (result.draft !== undefined) {
      setDraft(result.draft);
    }
    if (result.answer !== undefined) {
      setDraft('');
      props.onAnswer(props.prompt.id, result.answer);
    }
  });

  return <PromptPanel prompt={props.prompt} draft={draft} ascii={props.ascii} />;
}
