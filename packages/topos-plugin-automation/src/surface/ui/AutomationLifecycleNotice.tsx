import { AUTOMATION_LIFECYCLE_SCOPE } from '@topos/plugin-automation';

import { cx } from '@topos/ui/shared/lib/cx.js';
import styles from './automation-editor.module.css';

/**
 * **定时任务什么时候执行、什么时候不执行。**
 *
 * ## 为什么这段话必须出现在编辑页
 *
 * 后台服务跟着桌面应用生死。这件事在屏幕上此前只有一种现形方式：任务没跑，用户回来
 * 发现「运行记录」里什么都没有。人在**建这条任务的时候**就该读到这张契约，而不是等
 * 它没跑才发现——那时他要重新推测的不只是这一条任务，是这个功能到底能不能信。
 *
 * ## 为什么它不是「宽限窗」那一格的说明
 *
 * 那一格说的是"计划时刻过去之后还认多久"，是一个可调的数；这一段说的是**这个功能
 * 的边界**，一个字都不可调。合成一处的话，改宽限窗的人会以为把它调大就能补回停机
 * 期间错过的那些——而那件事没有任何设置做得到。
 *
 * ## 措辞
 *
 * 四条契约里最要紧的是「退出应用就不执行、错过不补跑」，因此它占了第一段的主句；
 * 「正在执行的那一次可能被中断」是同一段的收尾（它只对已经跑起来的那一次成立，
 * 摊开写会喧宾夺主）。第二段是**下一步**——按 `rules/user-facing-copy.md`，一段说明
 * 若说不出用户接下来该做什么，就只是一句免责声明。
 *
 * 「宽限窗」这三个字是这一屏下方那一格的原名，不是内部标识；写它是因为不写就会与
 * 那一格的说明打架（那里写着"在这段时间内启动，本次仍会执行"）。
 */
/**
 * 这两段话写成常量而不是 JSX 正文，是**语义上的**要求而不是排版洁癖：JSX 里跨行的
 * 文本在编译时会被合并成一行，行与行之间补一个空格——那条规则是为西文写的，中文里
 * 得到的是一句中间凭空多出一个空格的话，而源码上一个字都看不出不对。
 */
/**
 * **这一段与 `automation_create` 的回执是同一份说法**，逐字相同。
 *
 * 真相源是 `@topos/plugin-automation` 的 `AUTOMATION_LIFECYCLE_SCOPE`：模型建完一条
 * 任务之后要把这四条契约转告用户，而用户在这一屏上读到的必须是同一句话——两处各写
 * 一份的话，同一件事在屏幕上有两种说法，而用户读到哪一种取决于他是从表单进来的还是
 * 让模型代建的。本仓为此栽过一次（`SCHEDULER_SILENT` 曾被抄成两份，后半句分叉成
 * "请重启应用"与"请退出并重新打开应用"）。
 *
 * **它现在就是那个常量本身，不是一份逐字抄件。**
 *
 * 写下这段时界面还引不动那个包，于是先落了一份字面量，靠
 * `test/automation-lifecycle-copy.test.ts` 跨包读源码比对来守逐字一致，并写明
 * 「§9.1 落地之后换成 import、那条用例随之退役」。§9.1 就在同一个 PR 里落地了
 * （`package.json` 有依赖，`automation-draft.ts` 与 `automation-commands.ts` 都在引
 * 它的真类型），所以这里直接兑现——**一份靠测试守着的抄件，不如一次编译器管得住的
 * import**。
 *
 * 只引得动 `.` 入口那一半：这个常量落在那里（`src/lifecycle-notice.ts`），而
 * `./node` 带 `node:` 依赖、进不了 webview。
 */
export const LIFECYCLE_SCOPE = AUTOMATION_LIFECYCLE_SCOPE;

const LIFECYCLE_NEXT =
  '因此请按「某一次执行可能被错过」来安排重要任务。每一次执行的结果可在' +
  '「定时任务 → 运行记录」中查看；应用未运行期间错过的次数会显示在任务列表里。';

export function AutomationLifecycleNotice() {
  return (
    <section className={cx(styles.lifecycle)} data-tone="amber" data-automation-lifecycle="true">
      <h3 className={cx(styles.lifecycleTitle)}>执行时机</h3>
      <p className={cx(styles.lifecycleText)}>{LIFECYCLE_SCOPE}</p>
      <p className={cx(styles.lifecycleText)}>{LIFECYCLE_NEXT}</p>
    </section>
  );
}
