import { AUTOMATION_LIFECYCLE_SCOPE } from '@topos/plugin-automation';
import { Button } from '@topos/ui/controls.js';
import { CaretRight, X } from '@phosphor-icons/react';
import { useState } from 'react';

import { cx } from '@topos/ui/shared/lib/cx.js';
import {
  lifecycleNoticeOpen,
  rememberLifecycleNoticeOpen,
} from '../data/lifecycle-notice-preference.js';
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
 * 第一段是与 `automation_create` 回执共用的那一句（后台服务未运行就不执行、错过不补跑、
 * 正在执行的那一次可能被中断）。第二段先补桌面端自己的事实（后台服务随应用启动、关窗
 * 不退出、退出即停），再给**下一步**——按 `control/rules/user-facing-copy.md`，一段说明若说不出
 * 用户接下来该做什么，就只是一句免责声明。
 *
 * 「宽限窗」这三个字是这一屏下方那一格的原名，不是内部标识；写它是因为不写就会与
 * 那一格的说明打架（那里写着"在这段时间内启动，本次仍会执行"）。
 *
 * ## 读过之后它收得起来，而**收起不是消失**
 *
 * 用户报的是同一件事的另一半：这段话读第二遍起就只是噪音，而它占着编辑页顶上一整块。
 * 于是它有两档：
 *
 *  - **展开**（缺省，也是没表过态的人看到的那一档）：整宽的一条，右上角一个收起的出口。
 *  - **收起**：原地留下**一行**——一个可展开的「执行时机」。这一档买到的是高度，
 *    而不是把这条契约拿走：它说的是"退出应用就不执行、错过不补跑"，那是这个功能的
 *    硬边界，不是一句可有可无的免责声明。**一个用户读不到的边界，等于一个他不知道
 *    自己接受了的边界。**
 *
 * 收起与展开**都记在设备上**（`../data/lifecycle-notice-preference.ts`，那里写了记在
 * 哪、记多久、以及哪两种情况下它记不住）。两个方向都记，是因为只记一个方向的话，
 * "展开"就成了一个下次打开又被忘掉的动作。
 *
 * ## 收起那一档为什么不是一个旋转的箭头
 *
 * `control/rules/ux-design-principles.md` §3.3：减少动态效果下开合仍要看得出来，因此这里
 * **换的是形态而不是角度**——收着时是一行带 `▸` 的按钮，展开时是一整块带叉的告警。
 * 两档各自是一个静态形状，`prefers-reduced-motion` 下一个字都不用改。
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
 * 任务之后要把这段执行时机转告用户，而用户在这一屏上读到的必须是同一句话——两处各写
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

/**
 * **桌面端自己的那一半**：后台服务随应用启动，关窗不退出、退出即停止。这句话只对
 * 桌面端成立，所以不进 `AUTOMATION_LIFECYCLE_SCOPE`（那一份也发给命令行用户）。
 */
const LIFECYCLE_NEXT =
  '后台服务随应用启动：关闭窗口后应用仍在运行，任务照常执行；退出应用后任务不再执行。' +
  '因此请按「某一次执行可能被错过」来安排重要任务。每一次执行的结果可在' +
  '「定时任务 → 运行记录」中查看；应用未运行期间错过的次数会显示在任务列表里。';

export function AutomationLifecycleNotice() {
  /*
   * **初值只读一次。** `useState` 的惰性初始值：每一帧都去读一次存储，既没有必要，
   * 也会让"这一次会话里用户自己改过的那一下"与存储里的值打架。
   */
  const [open, setOpen] = useState(lifecycleNoticeOpen);
  const put = (next: boolean) => () => {
    setOpen(next);
    rememberLifecycleNoticeOpen(next);
  };
  if (!open) {
    return (
      <Button
        type="text"
        size="small"
        className={cx(styles.lifecycleSummary)}
        data-automation-lifecycle-summary="true"
        aria-expanded={false}
        icon={<CaretRight size={12} weight="bold" />}
        /*
         * **这句话要说得出下一步**：光一个「执行时机」说不清点下去会发生什么，
         * 而这一行是这条契约在收起之后唯一的入口。
         */
        title="展开执行时机说明"
        onClick={put(true)}
      >
        执行时机
      </Button>
    );
  }
  return (
    <section className={cx(styles.lifecycle)} data-tone="amber" data-automation-lifecycle="true">
      <div className={cx(styles.lifecycleHead)}>
        <h3 className={cx(styles.lifecycleTitle)}>执行时机</h3>
        {/*
         * **叉说的是"收起"，不是"以后再也不提"。** 这里的提示语因此把去处一并说了：
         * 用户按下去之后原地会留下一行，他随时展得回来。读屏那一侧读到的是同一句
         * （`aria-label`），而不是一个光秃秃的「关闭」。
         */}
        <Button
          type="text"
          size="small"
          data-automation-lifecycle-collapse="true"
          aria-expanded
          aria-label="收起执行时机说明"
          title="收起这段说明；之后可在原处展开"
          icon={<X size={14} />}
          onClick={put(false)}
        />
      </div>
      <p className={cx(styles.lifecycleText)}>{LIFECYCLE_SCOPE}</p>
      <p className={cx(styles.lifecycleText)}>{LIFECYCLE_NEXT}</p>
    </section>
  );
}
