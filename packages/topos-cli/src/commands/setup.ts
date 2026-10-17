/**
 * 配置向导的**逻辑层**：问哪些、默认填什么、怎么算填错了、填完往哪儿写。
 *
 * 组件那一半（`render/setup-wizard.tsx`）只画和收按键，一行 `node:fs` 都没有——
 * `layer-boundaries.test.ts` 守着这条，而它不是洁癖：非交互模式、stdio 服务端、
 * 测试进程里根本没有终端，校验规则却在那些地方同样要成立。
 *
 * ## 两条取舍
 *
 * **1. 密钥不预填。** 重跑向导时其余各项都填上上次的值（改配置，不是从头来过），
 * 唯独密钥留空——把一把已经存着的密钥重新画到屏幕上，是这个向导里唯一一处
 * 会凭空制造泄露面的地方。留空即"不改"，`applySetup` 据此跳过它。
 *
 * **2. 默认值也要过校验。** 系统用户名在 Windows 上可能是 `DOMAIN\user`，
 * 拿它当默认用户名，第一次开工作区就会以一个说不清的路径错误失败。过不了校验的
 * 系统值直接退回内置默认，而不是塞给用户让他自己发现。
 */
import path from 'node:path';

import { AGENT_HOME_DIRNAME, ScopeError, assertSafePathSegment } from '@topos/core';
import type { ProcessContext } from '@topos/core';

import { DEFAULT_USER_ID, DEFAULT_WORKSPACE_ID } from './config.js';
import { writeCliConfig, type CliConfigDoc } from './settings.js';
import { SELECTION_DOC_KEY } from './ws.js';

export interface SetupValues {
  readonly userId: string;
  readonly home: string;
  readonly workspaceId: string;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
}

export type SetupKey = keyof SetupValues;

export interface SetupField {
  readonly key: SetupKey;
  readonly label: string;
  /** 一行说明。**发现性靠它**：这是多数用户唯一一次读到这些概念的机会。 */
  readonly hint: string;
  /** 掩码显示。只有密钥是。 */
  readonly secret?: boolean;
  /** 返回一句错误即"填错了"，`undefined` 即通过。 */
  readonly validate: (value: string) => string | undefined;
}

/** 路径段校验直接借 core 那一处：另写一套迟早与真正建目录的那一处分叉。 */
function segmentError(value: string, label: string): string | undefined {
  if (value.trim() === '') {
    return `${label}不能为空。`;
  }
  try {
    assertSafePathSegment(value, label);
    return undefined;
  } catch (error) {
    return error instanceof ScopeError ? error.message : `${label}不是一个合法的目录名。`;
  }
}

function urlError(value: string): string | undefined {
  if (value.trim() === '') {
    return '端点地址不能为空。';
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? undefined
      : '端点地址得是 http 或 https。';
  } catch {
    return '这不是一个能解析的地址，形如 http://127.0.0.1:11434/v1。';
  }
}

function absolutePathError(value: string): string | undefined {
  if (value.trim() === '') {
    return '数据根不能为空。';
  }
  return path.isAbsolute(value)
    ? undefined
    : '数据根得是绝对路径——相对路径会随着你在哪个目录里敲命令而变。';
}

function nonEmptyError(value: string, label: string): string | undefined {
  return value.trim() === '' ? `${label}不能为空。` : undefined;
}

/**
 * 六个字段，**顺序即提问顺序**：先"你是谁、东西放哪儿"，再"用哪个模型"。
 *
 * 密钥排在地址与模型名之间是刻意的：它是唯一一个掩码字段，夹在两个明文字段
 * 中间时，用户更容易注意到自己正在输入一个不显示的东西。
 */
export const SETUP_FIELDS: readonly SetupField[] = [
  {
    key: 'userId',
    label: '用户名',
    hint: '你在这台机器上的身份，决定数据落在哪个用户目录下。',
    validate: (value) => segmentError(value, '用户名'),
  },
  {
    key: 'home',
    label: '数据根目录',
    hint: '会话和各项能力产生的数据都落在它下面。留着默认的就行。',
    validate: absolutePathError,
  },
  {
    key: 'workspaceId',
    label: '工作区',
    hint: '一个工作区是一套彼此独立的文件与会话，之后可以用 topos ws 切换。',
    validate: (value) => segmentError(value, '工作区'),
  },
  {
    key: 'baseUrl',
    label: '端点地址',
    hint: '模型接口地址，形如 http://127.0.0.1:11434/v1。',
    validate: urlError,
  },
  {
    key: 'apiKey',
    label: '密钥',
    hint: '明文存在配置文件里（权限 0600）。已经配过的话，留空即保持不变。',
    secret: true,
    validate: () => undefined,
  },
  {
    key: 'model',
    label: '模型',
    hint: '端点那边认识的模型名。',
    validate: (value) => nonEmptyError(value, '模型'),
  },
];

export interface SystemFacts {
  readonly username: string;
  readonly homedir: string;
}

/**
 * 把六格答案收上来的那一方。**返回 `undefined` 即用户放弃**。
 *
 * 做成接缝而不是直接调 ink：命令层的其余逻辑（写盘、退出码、"没终端就别问"）
 * 因此不必只能在真终端下被测；生产实现在 `commands/setup-ui.tsx` 里挂 ink。
 */
export type WizardRunner = (
  fields: readonly SetupField[],
  context: { readonly defaults: SetupValues; readonly ascii: boolean },
) => Promise<SetupValues | undefined>;

/** 过不了校验的系统值退回内置默认——塞给用户让他自己发现不算"有默认值"。 */
function usableUserId(username: string): string {
  return segmentError(username, '用户名') === undefined ? username : DEFAULT_USER_ID;
}

/**
 * 预填的那一份。已经配过的值优先于系统默认：重跑向导是**改配置**，不是从头来过。
 *
 * 密钥例外，见文件头第一条取舍。
 */
export function defaultSetupValues(
  system: SystemFacts,
  doc: CliConfigDoc,
  current?: { home?: string | undefined; workspaceId?: string | undefined },
): SetupValues {
  return {
    userId: doc.userId ?? usableUserId(system.username),
    home: current?.home ?? path.join(system.homedir, AGENT_HOME_DIRNAME),
    workspaceId: current?.workspaceId ?? DEFAULT_WORKSPACE_ID,
    baseUrl: doc.model?.baseUrl ?? '',
    apiKey: '',
    model: doc.model?.model ?? '',
  };
}

export interface SetupState {
  readonly index: number;
  readonly values: SetupValues;
  /** 上一次提交为什么没被接受。`undefined` 即没出过错。 */
  readonly error: string | undefined;
}

export function initialSetupState(values: SetupValues): SetupState {
  return { index: 0, values, error: undefined };
}

/**
 * 提交当前这一格。
 *
 * 空串即"接受默认值"——它不走校验：默认值要么来自上次配好的设置，要么已经在
 * `defaultSetupValues` 里过过一遍校验了。**填错了停在原地**，且不记下那个错值：
 * 记下它，用户回头看到的是一个自己以为填过的格子。
 */
export function advance(state: SetupState, submitted: string): SetupState {
  const field = SETUP_FIELDS[state.index];
  if (field === undefined) {
    return state;
  }
  const trimmed = submitted.trim();
  if (trimmed === '') {
    /*
     * **空提交也要过一遍校验。**
     *
     * "默认值已经在 `defaultSetupValues` 里过过校验"这句话对 `baseUrl` / `model`
     * 不成立：全新机器上它们是空串。一路回车会写出 `{baseUrl:'', model:''}`、
     * 打印「配置已写入」返回 0，而下一条命令立刻报「缺少模型端点配置」——
     * 本文件第 2 条纪律写的正是「放弃就什么都不写。半份配置比没有配置更难查」。
     */
    const missing = field.validate(state.values[field.key] ?? '');
    return missing === undefined
      ? { index: state.index + 1, values: state.values, error: undefined }
      : { index: state.index, values: state.values, error: missing };
  }
  const failure = field.validate(trimmed);
  if (failure !== undefined) {
    return { index: state.index, values: state.values, error: failure };
  }
  return {
    index: state.index + 1,
    values: { ...state.values, [field.key]: trimmed },
    error: undefined,
  };
}

export function isComplete(state: SetupState): boolean {
  return state.index >= SETUP_FIELDS.length;
}

/**
 * 落盘。**只写 `DocStore` 那两份**，引导文件不在这里——写它要知道用户主目录，
 * 而那是命令层才有的东西；混进来的代价是任何一次单测都会去碰真实的 `~`。
 *
 * 工作区仍然写 `cli/selection.json`（`ws use` 的落点），不在配置文档里另存一份。
 */
export async function applySetup(runtime: ProcessContext, values: SetupValues): Promise<void> {
  const patch: CliConfigDoc = {
    userId: values.userId,
    model: {
      baseUrl: values.baseUrl,
      model: values.model,
      // 留空即"不改"：向导不预填密钥，于是直接回车必须等于保持原样，
      // 而不是把已经存着的那把抹成空串。
      ...(values.apiKey.trim() === '' ? {} : { apiKey: values.apiKey.trim() }),
    },
  };
  await writeCliConfig(runtime, patch);
  await runtime.docs.write(
    SELECTION_DOC_KEY,
    `${JSON.stringify({ workspaceId: values.workspaceId }, null, 2)}\n`,
  );
}
