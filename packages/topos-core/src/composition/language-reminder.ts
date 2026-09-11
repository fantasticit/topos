/**
 * 组合根 · **每一轮把语言提醒追到消息流末端**。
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
 * 所以它排在所有注入之后（工作项 30、记忆 40、子代理收件箱 50）。**这是它唯一真实
 * 存在的座次约束**，断言在 `test/composition/interceptor-order.test.ts` 末尾。
 *
 * 此处原本还写着「又必须在上下文估算（60）之前」——**那是编的**：估算挂在
 * `agent/request` 上（`@topos/plugin-context` 的 `pressure.ts`），这一条挂在
 * `agent/pre-step`，两个不同事件上的处理器之间 order 数字不产生任何先后关系，
 * 同一步里 pre-step 永远先跑。独立评审实测证伪：55→65 当时红 1 条，而红的正是那条
 * 写着这个约束的断言本身——把它从「三条注入」那张表里摘掉之后，55→65 与 55→80 都
 * 如实红 0 条（51–99 之间行为完全相同：pre-step 上最后一个注入是 50）。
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

/*
 * 注册。**句柄不留**——与 `session/model-visible.ts` 里那几条内置投影器同一形态：
 * 这是随 core 一起发的座次，没有"卸下来"的场景（卸掉的后果是一个部署静默失去这条
 * 约束）。此处原本把返回的 disposer 导出成 `disposeLanguageReminderInterceptor`，
 * 理由写着"用例要能把它从进程级注册表上卸下来"——**全仓零引用，包外也拿不到它
 * （`composition/index.ts` 只导出 `attachLanguageReminder`）**，正是 CLAUDE.md 点名的
 * `orphanJobsOf` 形态：有实现、有导出、零调用者，外加一句编出来的存在理由。
 */
registerRunInterceptor({
  id: 'language-reminder',
  order: RUN_INTERCEPTOR_ORDERS['language-reminder'],
  attach: attachLanguageReminder,
});
