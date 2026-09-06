import { type UiSession } from '@/features/conversation/model/session.js';

/**
 * **这一轮还没结束吗。**
 *
 * 三档为真，而 `needs-input` 是其中最容易被漏掉的那一档：它的语义是
 * **「还在跑，但在等你」**——宿主那边 `parkInput` / `parkPermission` 把运行挂着，
 * 预算没释放、`finally` 没跑、排队的下一句也没派出去。
 *
 * 此前输入框那个圆钮只按 `running | queued` 判忙，于是一弹出提问卡，圆钮就从
 * 转圈变回箭头——用户看到的是**「任务做完了」**，而实际上它正卡在等他回话。
 * 把它算成"不在跑"还有第二个后果：那一刻圆钮的动作是"发送"，而宿主此时收到
 * `session.submit` 只会把它排进队列，用户以为自己在回答问题。
 *
 * `queued` 与 `running` 同档：那句话已经交出去了，只是还没轮到它。
 *
 * ## 上面第二条顾虑的适用范围后来被收窄了
 *
 * 「那一刻圆钮的动作是发送」现在**只在输入框空着时**才算缺陷。手上有草稿时圆钮就是
 * 发送钮，按下去那一句进队列——当年那条顾虑的要害是**静默**（排进去了而屏幕上没有
 * 一处说得出来），而排队条把静默那一半消掉了。判据在 `AppComposer.tsx` 的
 * `stopsRatherThanSends`，原委见 `openspec/changes/topos-session-queue` 的 D5。
 *
 * **本函数一个字没改**：它答的仍是「这一轮结束没有」；变的是圆钮的形态从此不再单看它。
 *
 * 判据单独成一个函数而不是内联在组件里，是因为**它有两个消费者**（圆钮的忙态与
 * 圆钮的动作），而两处各写一遍布尔表达式的下场是其中一处漏掉一档——那正是
 * 这个缺陷的原样。
 */
export function runInFlight(phase: UiSession['phase'] | undefined): boolean {
  return phase === 'running' || phase === 'queued' || phase === 'needs-input';
}
