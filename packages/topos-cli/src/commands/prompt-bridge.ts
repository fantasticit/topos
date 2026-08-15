/**
 * 把"界面按了什么键"接到"驱动在等什么答案"上。
 *
 * **早到的应答必须被接住。** 驱动是先把 `prompt-opened` 推给界面、再注册等待的，
 * 而界面完全可以在收到事件的同一个调用栈里就把答案给出来（自动应答、预设策略、
 * 或者用户恰好按得快）。此时等待表里还没有这一项——直接丢掉，运行体就会永远等
 * 一个已经给过的答案。
 *
 * 这与传输层「迟到的订阅者」是同一个竞态的镜像：那边是值先到、监听器后来，
 * 这边是答案先到、等待方后来。两边都不能靠"调换顺序"解决——先注册等待再推事件，
 * 会让非交互路径的 `prompt-closed` 抢在 `prompt-opened` 前面发出。
 *
 * 一次性模式与持续会话共用它：**同一个竞态没有理由被解两遍**，而解错的那一遍
 * 会以"偶尔卡住不动"的形态出现——那是最难被归因到应答通道上的一种故障。
 */
import type { PromptAnswer, PromptView } from '../render/types.js';

export interface PromptBridge {
  /** 驱动来问。**一定会落定**——要么用户按了，要么运行收尾时按取消收场。 */
  readonly ask: (prompt: PromptView) => Promise<PromptAnswer>;
  /** 界面按下的答案。 */
  readonly answer: (id: string, given: PromptAnswer) => void;
}

export function createPromptBridge(): PromptBridge {
  const waiting = new Map<string, (given: PromptAnswer) => void>();
  const early = new Map<string, PromptAnswer>();
  return {
    ask: (prompt) =>
      new Promise<PromptAnswer>((resolve) => {
        const given = early.get(prompt.id);
        if (given !== undefined) {
          early.delete(prompt.id);
          resolve(given);
          return;
        }
        waiting.set(prompt.id, resolve);
      }),
    answer: (id, given) => {
      const resolve = waiting.get(id);
      if (resolve === undefined) {
        // 答案先于等待到达：攒住它，`ask` 一来就取用。
        early.set(id, given);
        return;
      }
      waiting.delete(id);
      resolve(given);
    },
  };
}
