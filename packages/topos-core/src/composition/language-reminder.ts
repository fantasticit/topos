/**
 * 组合根 · **每一步把语言提醒刷到消息流末端**。
 *
 * 为什么要有这条拦截器、为什么不是"再把系统提示写狠一点"，全文在
 * `session/language-reminder.ts` 的文件头（带 907 条历史思考的实测分布）。
 * 一句话：系统提示只在对话最开头出现一次，而近端上下文几乎全是英文的命令与工具输出，
 * 对话越长，模型的语言选择越被近端 token 带走。
 *
 * ## 为什么这一条的实现留在 core
 *
 * 这张表上其余几条的实现都搬进了各自的插件包，而"用用户的语言回答"不属于任何一块
 * 能力：它是**运行时对模型的基本要求**，与装没装记忆、工作项、子代理无关
 * （`prompts/90-language.md` 也在 core）。放进任何一个插件，都会让"没装那个插件的
 * 部署"静默失去这条约束。
 *
 * ## 为什么座次是 55
 *
 * 提醒要尽量靠近这一轮的末尾，而先后由 seq 决定：谁最后写事件，谁的消息排后面。
 * 所以它排在所有注入之后（工作项 30、记忆 40、子代理收件箱 50），又必须在
 * 上下文估算（60）之前——那一步要把本步真正发出去的东西算进预算，漏掉这一条
 * 就会在最接近上限时少算一截。
 *
 * **实测落点是"紧挨这一轮用户消息的前面"**：`agent/pre-step` 跑在用户输入落盘之前，
 * 而它是「要改内容的东西」唯一的落点（`agent/request` 那一步请求已经封印，
 * 明文禁止再改）。这个位置反而更好——提醒与用户原话紧挨着，而用户原话本身就是
 * "用户在用哪门语言"的样本，规则与样本相邻比规则孤零零待在几千 token 之前强得多。
 */
import { AGENT_PRE_STEP } from '../loop/events.js';
import type { Disposer } from '../registry/disposer.js';
import { languageReminderEvent } from '../session/language-reminder.js';

import { RUN_INTERCEPTOR_ORDERS, registerRunInterceptor } from './interceptors.js';
import type { RunInterceptorContext } from './interceptors.js';

/**
 * **一轮一条。**
 *
 * 不是每步一条：一次运行里每次工具调用都是一步，二十步就会在历史里留下二十条
 * 一模一样的提醒。也不是整条会话一条——那退回成"只在开头说过一次"，正是要修的缺陷。
 *
 * `writtenTurn` 记的是"这一轮写过了没有"，它随拦截器实例走：拦截器**随本次运行来去**
 * （`attachRunInterceptors` 跑完就摘），因此不必操心跨运行的清理。
 */
export function attachLanguageReminder(context: RunInterceptorContext): Disposer {
  const { run } = context;
  const log = run.session.log;
  const bus = run.session.workspace.process.registry.events;
  let writtenTurn = -1;
  return bus.use(AGENT_PRE_STEP, async (payload, next) => {
    if (payload.runId !== run.runId || payload.turnIndex === writtenTurn) {
      return next();
    }
    writtenTurn = payload.turnIndex;
    await log.append([languageReminderEvent(run.runId)]);
    return next();
  });
}

/** 注册。**摘得掉**——用例要能把它从进程级注册表上卸下来。 */
export const disposeLanguageReminderInterceptor: Disposer = registerRunInterceptor({
  id: 'language-reminder',
  order: RUN_INTERCEPTOR_ORDERS['language-reminder'],
  attach: attachLanguageReminder,
});
