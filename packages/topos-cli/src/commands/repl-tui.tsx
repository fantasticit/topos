/**
 * 持续会话的界面宿主：**把界面的按键接到循环上**（design D4 / D6）。
 *
 * 循环只认「给我下一行」这一个动作，谁给的它不关心（见 `repl/types.ts` 的 `ReadLine`）。
 * 此前给它行的是 `repl/stdin.ts`——打一个 `> `、阻塞等一行 readline。本模块把它替掉：
 * 输入框是**常驻**的，模型正在吐字时它也在那儿，用户随时能打字。
 *
 * 三处接线值得单独说明：
 *
 *  1. **斜杠命令的输出走视图事件，不走标准输出。** 界面正占着这块屏幕，
 *     直接打出去的行会被下一次重绘擦掉一半。于是 `io.out` 变成一条 `note` 事件，
 *     冻结进静态区——顺带得到了"命令回执可回看"这件好事。
 *  2. **中断键的处置在这里，不在界面里。** 界面只报告"按了中断"，而
 *     「掐当前轮」还是「退出程序」取决于此刻有没有一轮在跑，那是宿主知道的事。
 *  3. **渲染函数是可替换的接缝。** 生产接 ink 的 `render`，测试接
 *     `ink-testing-library` 的——于是"按下 Ctrl+C 会发生什么"能在没有 TTY 的
 *     进程里被真的按一次，而不是靠读代码断言。
 */
import { render } from 'ink';
import type { ReactElement } from 'react';

import { ReplApp } from '../render/repl-app.js';
import type { BannerFacts, StatusFacts } from '../render/status-bar.js';
import type { PromptAnswer, PromptView, ViewEvent } from '../render/types.js';
import type { UsageSettings } from '../render/usage.js';
import { IDLE, pressInterrupt, relaxInterrupt } from '../repl/interrupt.js';
import type { InterruptState } from '../repl/interrupt.js';
import type { ReadLine } from '../repl/types.js';
import type { ReplEvent } from '../render/session-model.js';
import type { CliIo } from '../cli.js';

import type { InterruptSource } from './drive.js';
import { INK_REPL_RENDER_OPTIONS } from './ink-options.js';
import { createPromptBridge } from './prompt-bridge.js';

/** 一次挂载。**换渲染库要动的就是这个类型的实现，别处一行不改。** */
export interface MountedRepl {
  rerender(node: ReactElement): void;
  unmount(): void;
}

export type RenderRepl = (node: ReactElement) => MountedRepl;

/** 会随命令（`/model`、`/ws`、`/new`）变化的那几项事实。 */
export interface ReplShellFacts {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly modelName: string;
  readonly branch: string | undefined;
  readonly cwd: string | undefined;
}

export interface ReplUiOptions {
  readonly onBusySubmit?: (prompt: string) => Promise<void>;
  readonly productName: string;
  readonly version: string;
  readonly ascii: boolean;
  readonly settings: UsageSettings;
  /** 取当前事实。**每次重绘都问一遍**：`/model` 改的是会话对象，不是这里的副本。 */
  readonly facts: () => ReplShellFacts;
  readonly render?: RenderRepl | undefined;
  readonly now?: (() => number) | undefined;
  readonly intervalMs?: number | undefined;
  /**
   * 输入流。**只用来听"它结束了"**（按键由界面自己收）。
   *
   * 没有它，标准输入关掉之后这场会话会永远等下去：界面的输入框在等按键，
   * 而按键的来源已经没了——现象是一个再也退不出去的进程。终端断开、
   * 或者有人把内容管进来跑一段脚本化的对话，都会走到这条路上。
   */
  readonly stdin?: NodeJS.ReadableStream | undefined;
}

export interface ReplUi {
  /** 交给循环的输入端。**返回 `undefined` 即这场对话到此为止**。 */
  readonly readLine: ReadLine;
  /** 交给循环的输出端：命令回执与错误都变成视图事件。 */
  readonly io: CliIo;
  readonly onEvent: (event: ViewEvent) => void;
  /** 应答通道。界面上真有人可问，因此它**总是存在**（与非交互模式相反）。 */
  readonly onPrompt: (prompt: PromptView) => Promise<PromptAnswer>;
  readonly onTurnStart: (prompt: string) => void;
  readonly onTurnEnd: () => void;
  readonly interrupt: InterruptSource;
  unmount(): void;
}

export function mountReplUi(options: ReplUiOptions): ReplUi {
  const listeners = new Set<(event: ReplEvent) => void>();
  const interrupts = new Set<() => void>();
  const prompts = createPromptBridge();
  const source = {
    subscribe(listener: (event: ReplEvent) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const push = (event: ReplEvent): void => {
    for (const listener of listeners) {
      listener(event);
    }
  };

  let pending: ((line: string | undefined) => void) | undefined;
  let running = false;
  let armed: InterruptState = IDLE;
  let notice: string | undefined;
  let done = false;
  const now = options.now ?? Date.now;
  // 挂载结果放在一个盒子里：`view()` 与 `refresh()` 互相引用，而挂载又必须
  // 发生在两者定义之后——盒子是这里唯一不需要提升声明就能成立的写法。
  const mounted: { current: MountedRepl | undefined } = { current: undefined };

  const refresh = (): void => {
    mounted.current?.rerender(view());
  };

  /** 收场：**把在等的那次读唤醒**，否则循环会永远停在 `await readLine()` 上。 */
  const finish = (): void => {
    done = true;
    const resolve = pending;
    pending = undefined;
    resolve?.(undefined);
  };

  const submit = (text: string): void => {
    armed = relaxInterrupt(armed);
    const resolve = pending;
    pending = undefined;
    if (resolve === undefined && running && options.onBusySubmit !== undefined) {
      void options.onBusySubmit(text).then(
        () => push({ kind: 'receipt', level: 'info', text: `追加指令已保存：${text}` }),
        (error: unknown) => push({ kind: 'receipt', level: 'error', text: String(error) }),
      );
      return;
    }
    notice =
      resolve === undefined
        ? // 没有人在等（上一轮还在跑）就说清楚，而不是排队：排队意味着这句话
          // 要等几十秒才生效，而那时用户早已忘了自己排过什么。
          '这一轮还在跑：先按 Ctrl+C 中断它，或等它收尾。'
        : undefined;
    resolve?.(text);
    refresh();
  };

  const onInterrupt = (): void => {
    const decision = pressInterrupt(armed, { running, now: now() });
    armed = decision.state;
    if (decision.action === 'abort-turn') {
      notice = '正在中止这一轮——会话与历史都留着，收尾后接着说。';
      for (const handler of interrupts) {
        handler();
      }
      refresh();
      return;
    }
    if (decision.action === 'warn') {
      // **第一次只提示**：一次误触把整场对话丢掉，代价太大。
      notice = '再按一次 Ctrl+C 退出（这一场对话就到此为止）。';
      refresh();
      return;
    }
    notice = '再见。';
    refresh();
    finish();
  };

  const view = (): ReactElement => {
    const facts = options.facts();
    const banner: BannerFacts = {
      productName: options.productName,
      version: options.version,
      sessionId: facts.sessionId,
      modelName: facts.modelName,
      // 工作区不进横幅：它在状态栏里常驻，而横幅那三行各答一个问题
      // （这是什么程序 / 哪个模型的哪场会话 / 在哪个目录干活）。
      cwd: facts.cwd,
    };
    const status: Omit<StatusFacts, 'usage' | 'writes'> = {
      modelName: facts.modelName,
      workspaceId: facts.workspaceId,
      branch: facts.branch,
      cwd: facts.cwd,
      settings: options.settings,
    };
    return (
      <ReplApp
        source={source}
        banner={banner}
        status={status}
        ascii={options.ascii}
        onSubmit={submit}
        onInterrupt={onInterrupt}
        onActivity={() => {
          armed = relaxInterrupt(armed);
        }}
        onAnswer={prompts.answer}
        {...(options.intervalMs === undefined ? {} : { intervalMs: options.intervalMs })}
        {...(notice === undefined ? {} : { notice })}
      />
    );
  };

  // 滚动交给终端 scrollback；Ctrl+C 由宿主自己判「中断 / 退出」。
  const mount = options.render ?? ((node: ReactElement) => render(node, INK_REPL_RENDER_OPTIONS));
  mounted.current = mount(view());
  // 输入端结束即这场对话结束（EOF、管道关闭、终端断开）。**不是错误**，
  // 就是没有下一句了——与按行读那条路的处置一模一样。
  const onInputEnd = (): void => finish();
  options.stdin?.once('end', onInputEnd);
  options.stdin?.once('close', onInputEnd);

  return {
    readLine: () =>
      new Promise<string | undefined>((resolve) => {
        if (done) {
          resolve(undefined);
          return;
        }
        pending = resolve;
        refresh();
      }),
    io: {
      // **回执，不是通知**：它是对用户刚敲下的那个命令的答复，与模型的回答处在
      // 同一个位置上——`/help` 的十行清单要能往回翻，而通知是走过就算的旁白
      // （两者的归属见 `render/session-model.ts` 的 `TurnEvent`）。
      out: (text) => push({ kind: 'receipt', level: 'info', text }),
      err: (text) => push({ kind: 'receipt', level: 'error', text }),
    },
    onEvent: push,
    onPrompt: prompts.ask,
    onTurnStart: (prompt) => {
      running = true;
      notice = undefined;
      push({ kind: 'turn-started', prompt });
    },
    onTurnEnd: () => {
      running = false;
      push({ kind: 'turn-ended' });
    },
    interrupt: {
      subscribe(handler: () => void): () => void {
        interrupts.add(handler);
        return () => interrupts.delete(handler);
      },
    },
    unmount: () => {
      finish();
      options.stdin?.removeListener('end', onInputEnd);
      options.stdin?.removeListener('close', onInputEnd);
      mounted.current?.unmount();
    },
  };
}
