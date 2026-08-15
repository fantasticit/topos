/**
 * 配置向导的界面（stepper）。
 *
 * **这一半只画和收按键。** 字段是什么、怎么算填错了、填完往哪儿写，全在
 * `commands/setup.ts`——本文件既不认识运行时协议，也不碰文件系统
 * （`layer-boundaries.test.ts` 逐文件守着这两条）。分开的直接好处是：
 * 校验规则在没有终端的地方（非交互模式、stdio 服务端）同样成立，
 * 且能用一行断言测。
 *
 * ## 为什么不引一个 stepper 组件库
 *
 * 本包的运行时依赖是**逐个点名**的白名单（`dependency-audit.test.ts`），
 * 而这里要的东西就是"一次显示一格、回车前进"。真正有分量的部分（键位映射）
 * 已经在 `render/input.tsx` 里写好并测过了，本文件直接复用 `applyInputKey`——
 * 于是向导里的退格、粘贴、Ctrl 的行为与主输入框**逐字一致**，
 * 而不是"看上去差不多"。
 *
 * ## 三条取舍
 *
 *  1. **不自绘光标、不做行编辑**，与 `prompt.tsx` 同一条：终端里的完整行编辑
 *     是另一个量级的工程，而它对"填六个格子"没有增量价值。
 *  2. **密钥掩码，但长度可见。** 一个字都不显示的输入框会让人怀疑键盘没在响应；
 *     显示原文则等于把密钥画在屏幕上（还会进终端回滚缓冲区）。
 *  3. **走过的格子留在屏幕上。** 向导的价值有一半是"我刚才填了什么"，
 *     一步一清屏的话，填到第五格时用户已经不记得数据根写的是哪儿了。
 */
import { Box, Text, useInput } from 'ink';
import { useRef, useState } from 'react';
import type { ReactElement } from 'react';

import { applyInputKey } from './input.js';
import { INPUT_ROW, LAYOUT } from './theme.js';

/** 一格。**不认识任何领域类型**：校验逻辑由调用方以函数形式传进来。 */
export interface WizardField {
  readonly key: string;
  readonly label: string;
  readonly hint: string;
  readonly secret?: boolean | undefined;
}

export interface SetupWizardProps {
  readonly fields: readonly WizardField[];
  /** 每格的预填值，按 `key` 取。回车即接受它。 */
  readonly defaults: Readonly<Record<string, string>>;
  /** 当前停在第几格。**由上层持有**——组件自己记，就会与落盘那一步各说各话。 */
  readonly index: number;
  /** 已经填定的值，按 `key` 取。走过的格子显示它。 */
  readonly values: Readonly<Record<string, string>>;
  /** 上一格为什么没被接受。 */
  readonly error?: string | undefined;
  readonly ascii: boolean;
  readonly onSubmit: (text: string) => void;
  /** 是否接收按键。写盘那一刻交出去，免得多敲的回车落进下一格。 */
  readonly active?: boolean | undefined;
}

/** 掩码：长度照实，字符不显示。空串仍然是空串——那是"还没输入"。 */
export function maskSecret(value: string, ascii: boolean): string {
  return (ascii ? '*' : '•').repeat([...value].length);
}

/** 已填格子的一行。密钥同样掩码：它填完之后照样留在屏幕上。 */
export function filledLine(field: WizardField, value: string, ascii: boolean): string {
  const shown = field.secret === true ? maskSecret(value, ascii) : value;
  return `${field.label}：${shown === '' ? '（未填）' : shown}`;
}

function StepList(props: {
  readonly fields: readonly WizardField[];
  readonly index: number;
  readonly values: Readonly<Record<string, string>>;
  readonly ascii: boolean;
}): ReactElement {
  return (
    <Box flexDirection="column">
      {props.fields.slice(0, props.index).map((field) => (
        <Text key={field.key} color={INPUT_ROW.muted}>
          {filledLine(field, props.values[field.key] ?? '', props.ascii)}
        </Text>
      ))}
    </Box>
  );
}

/**
 * 向导本体。
 *
 * 草稿是组件自己的状态，且有一份**同步副本**——理由与 `render/input.tsx` 里
 * 那一处逐字相同：ink 批处理状态提交，而按键回调是同步连着来的，
 * 没有 ref 的话打字快一点就会丢掉最后一个字符。
 */
export function SetupWizard(props: SetupWizardProps): ReactElement {
  const [draft, setDraft] = useState('');
  const draftRef = useRef('');
  const field = props.fields[props.index];

  useInput(
    (input, key) => {
      const result = applyInputKey(draftRef.current, input, key);
      if (result.draft !== undefined) {
        draftRef.current = result.draft;
        setDraft(result.draft);
      }
      if (result.submit !== undefined) {
        draftRef.current = '';
        setDraft('');
        props.onSubmit(result.submit);
      }
    },
    { isActive: (props.active ?? true) && field !== undefined },
  );

  if (field === undefined) {
    return <Box />;
  }

  const fallback = props.defaults[field.key] ?? '';
  const shown = field.secret === true ? maskSecret(draft, props.ascii) : draft;
  const cursor = props.ascii ? '_' : '▏';

  return (
    <Box flexDirection="column" paddingX={LAYOUT.gutter}>
      <Text bold>{`配置 topos（${String(props.index + 1)}/${String(props.fields.length)}）`}</Text>
      <StepList
        fields={props.fields}
        index={props.index}
        values={props.values}
        ascii={props.ascii}
      />
      <Box marginTop={1} flexDirection="column">
        <Text bold>{field.label}</Text>
        <Text color={INPUT_ROW.muted}>{field.hint}</Text>
        {fallback === '' ? undefined : (
          <Text color={INPUT_ROW.muted}>{`直接回车即用：${
            field.secret === true ? maskSecret(fallback, props.ascii) : fallback
          }`}</Text>
        )}
      </Box>
      {props.error === undefined ? undefined : <Text color="red">{props.error}</Text>}
      <Box marginTop={1} paddingX={INPUT_ROW.paddingX} backgroundColor={INPUT_ROW.background}>
        <Text color={INPUT_ROW.foreground}>
          {shown}
          {cursor}
        </Text>
      </Box>
    </Box>
  );
}
