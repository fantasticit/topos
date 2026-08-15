/**
 * 交互模式的界面挂载点。
 *
 * 单独成文件、且做成一个**可替换的接缝**，理由有两个：
 *
 *  1. ink 的 `render()` 会去摸真实的 stdout 与 raw mode。命令层的其余逻辑
 *     （退出码、应答通道、JSON 输出）不该因此只能在 TTY 下被测。
 *  2. design 承诺「换渲染库不影响协议消费路径」。真到换库那天，
 *     要动的是本文件，`drive.ts` 一行不改。
 */
import { render } from 'ink';

import { TranscriptApp } from '../render/app.js';
import type { PromptAnswer } from '../render/types.js';
import type { ViewEventSource } from '../render/use-transcript.js';

import { INK_ONESHOT_RENDER_OPTIONS } from './ink-options.js';

export interface MountOptions {
  readonly source: ViewEventSource;
  readonly ascii: boolean;
  /** 应答通道。**不给即没有通道**——面板只呈现不收键。 */
  readonly onAnswer?: ((id: string, answer: PromptAnswer) => void) | undefined;
}

export interface MountedTui {
  unmount(): void;
}

/** 挂载界面。测试注入自己的实现，生产走 ink。 */
export type MountTui = (options: MountOptions) => MountedTui;

export const mountInkTui: MountTui = (options) => {
  const instance = render(
    <TranscriptApp
      source={options.source}
      ascii={options.ascii}
      {...(options.onAnswer === undefined ? {} : { onAnswer: options.onAnswer })}
    />,
    { ...INK_ONESHOT_RENDER_OPTIONS },
  );
  return {
    unmount(): void {
      instance.unmount();
    },
  };
};
