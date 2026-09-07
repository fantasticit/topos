/**
 * 产物插件**往运行时里挂东西的那一处**：只有一条——约定输出目录的轮次末收录。
 *
 * 本包不注册任何模型可见事件的投影规则，而这一点值得写下来免得下一个人去找：
 * `artifact.published` / `artifact.superseded` 是 **agent 事件**（跑完就散了），
 * 不进会话日志——`src/session/` 全目录零产物引用。因此这里没有投影器要注册，
 * 也没有"投影时凭空拼接"要自查。它们的线上形状仍住在 `@topos/core/protocol`：
 * 协议零运行时依赖是它存在的全部理由，而 webview 引的正是它。
 *
 * 为什么是 import 副作用：与 core 的 `session/model-visible.ts` 同一条理由——
 * 注册表与它的内容分家，就会出现"谁先 import 决定表里有没有东西"的加载顺序地雷，
 * 而地雷不会有任何东西报错。**引了这个包，收录器就已经在表里**。
 */
import path from 'node:path';

import { AGENT_TURN_STOPPING, type Disposer, type SessionContext } from '@topos/core';
import {
  RUN_INTERCEPTOR_ORDERS,
  registerRunInterceptor,
  type RunInterceptorContext,
} from '@topos/core/extension';

import { collectOutputDir } from './artifact/collect.js';
import {
  ARTIFACT_COLLECT_FAILED_CODE,
  ARTIFACT_COLLECT_SKIPPED_CODE,
  DEFAULT_OUTPUT_DIRNAME,
  announcedArtifacts,
  artifactConfigOf,
} from './runtime.js';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 交付目录被体量闸门挡下时对用户说的那句话。**句子在这一层组织，不在运行时里**：
 * 只有这里知道这个部署把交付目录叫什么名字。
 *
 * 三段齐（`rules/user-facing-copy.md`）：本轮没收录任何东西、为什么、他此刻能做什么。
 *
 * **这件东西在界面上叫「产物」，不叫「交付物」**：`capability-label.ts` 的正式名称表、
 * 输入框的「本会话产物」、转录里那一栏用的都是前者。同一条链路上两个词，用户会以为
 * 是两样东西。
 *
 * **不写"删掉"**：产物是快照，但资料库那一页会把交付目录里已经不存在的行藏起来
 * （`topos-host/src/library-rpc.ts` 的 `listable`）——叫用户删，等于叫他把先前的产出
 * 从那一页上抹掉。移出去则两头都在。
 *
 * **也不写"重试"**：界面上没有"重试收录"这个动作，收录发生在每一轮末尾。指向一个
 * 不存在的入口比不给下一步更糟。
 */
function skippedMessageOf(dirname: string, skipped: { files: number; limit: number }): string {
  return (
    `工作区的 ${dirname} 目录中有 ${String(skipped.files)} 份文件，` +
    `超过单轮收录上限 ${String(skipped.limit)} 份，本轮未收录任何产物。` +
    `请将不作为产物的内容（例如解压出的整包、依赖目录）移出该目录，下一轮将照常收录。`
  );
}

/**
 * **这条提醒在一条会话里只说一遍，直到情况变了为止。**
 *
 * 收录挂在**每一轮**末尾：目录一天不整理，用户每问一句就多一条黄条，而那本身就是这次
 * 要消灭的那种刷屏。
 *
 * ## 键为什么是**会话**，不是工作区、也不是运行
 *
 * 这条通知走的是 `config.events`，而那是一个**会话级**出口（宿主把它发给某一条会话的
 * 客户端）。抑制的作用域必须与消息可见的作用域对齐，否则两头都是错的：
 *
 * - 按**工作区**记（这里的第一版就是），同一个工作区里第二条会话**永远看不到这句话**
 *   ——用户新开一个任务，交付目录整批不收，屏幕上一个字都没有。更糟的是子代理：它的
 *   事件出口是 `undefined`（`plugin-subagent/src/child.ts`），而子会话开在**同一个工作区
 *   对象**上，于是它先跑完、先占掉名额、把通知发进空出口，父运行随后被判成"已经说过"。
 * - 按**运行**记等于没有抑制：用户每说一句就是一次新运行。
 *
 * ## 情况变了要重新说
 *
 * 两种「变了」：份数变了（目录真的动过，上一句不再准），以及**收录成功过一次**——那说
 * 明用户已经照着提示整理过了，此后再超限是一件新的事。少了后一条，用户整理干净又灌满
 * 时会得到一片沉默。
 */
let announcedSkips = new WeakMap<SessionContext, number>();

function shouldAnnounceSkip(session: SessionContext, files: number): boolean {
  if (announcedSkips.get(session) === files) {
    return false;
  }
  announcedSkips.set(session, files);
  return true;
}

/** 这一轮正常收录了：把「已经提醒过」忘掉，下次超限重新说。 */
function forgetSkip(session: SessionContext): void {
  announcedSkips.delete(session);
}

/**
 * 约定输出目录的收录：挂在**轮次终止**拦截点上，一次运行一份，跑完就摘。
 *
 * 四处取舍：
 *  1. **挂拦截点而不是写进主循环**：收录是交付面的事，循环不该认识产物。
 *     这正是四个拦截点存在的理由（design `topos-agent-loop` D1）。
 *  2. **轮次末而不是文件写入时**：写到一半的文件不该被当成交付物（design D1）。
 *  3. **`await next()` 之后才扫**：让链条上其余拦截器先跑完，收录看到的是
 *     这一轮最终的目录状态。
 *  4. **没配交付面就整块不装**（`preview.seam` 那条样板）：返回 `undefined`
 *     等于这次运行上根本没有这条钩子，而不是装一条什么都不做的。
 *
 * 收录失败**不让轮次失败**：一次扫描出问题（目录权限、磁盘满）不该把一次
 * 本来干完了的运行拖下水。失败经通知事件如实说出来，而不是静默吞掉。
 */
function attachOutputCollector({ run, config }: RunInterceptorContext): Disposer | undefined {
  const artifacts = artifactConfigOf(config);
  if (artifacts === undefined || artifacts.outputDir === false) {
    return undefined;
  }
  const workspace = run.session.workspace;
  const dirname = artifacts.outputDir ?? DEFAULT_OUTPUT_DIRNAME;
  const dir = path.join(workspace.scope.root, dirname);
  const bus = workspace.process.registry.events;
  return bus.use(AGENT_TURN_STOPPING, async (payload, next) => {
    /*
     * **只管自己那次运行的轮次终止**（与工作项注入、记忆注入同一条纪律）。
     *
     * 拦截器注册在**进程级**总线上。不认自己那次运行的话，同进程里每一次在飞的
     * 运行都会对**任何**一次轮次终止做一次全目录扫描——而 `out/` 是工作区级的，
     * 大家扫的是同一个目录。拦截器是 `await next()` 之后才扫，链条按注册顺序展开，
     * 于是**最后起跑的那次运行排在最深处、先扫、把内容领走**，其余的被摘要去重挡掉。
     * 实测形态：「任务 a 发起了多个子代理，这时候我发起了新的任务 b，任务 b 里
     * 显示了任务 a 子代理的产物」——后开的 b 把先开的 a 及其子代理的产出全领走了。
     *
     * 注意错的是**谁把它宣告出去**，不是归属本身：`origin` 一直取自载荷，
     * 因此那条串到 b 的事件带的是 a 的 `runId`。宣告走的却是**注册这份收录器的
     * 那次运行**的事件出口，两者在并发时分了家。
     *
     * 判据用 `runId` 而不是 `sessionId`：同一会话的第二次运行有它自己的一份收录器。
     */
    if (payload.runId !== run.runId) {
      return next();
    }
    await next();
    try {
      const result = await collectOutputDir({
        // 收录到的每一件都要上线：宣告接在资料库的发布口上，两条产生路径共用。
        library: announcedArtifacts(run, config),
        fs: workspace.process.workspaceFs,
        dir,
        origin: { sessionId: payload.sessionId, runId: payload.runId },
      });
      if (result.skipped === undefined) {
        forgetSkip(run.session);
      } else if (shouldAnnounceSkip(run.session, result.skipped.files)) {
        config.events?.({
          type: 'notice',
          level: 'warn',
          code: ARTIFACT_COLLECT_SKIPPED_CODE,
          message: skippedMessageOf(dirname, result.skipped),
        });
      }
    } catch (error) {
      config.events?.({
        type: 'notice',
        level: 'warn',
        code: ARTIFACT_COLLECT_FAILED_CODE,
        /*
         * 与上面那条同一套措辞纪律（`rules/user-facing-copy.md`）：界面正式名称是
         * 「产物」，且必须说得出下一步。底层原因照实带上——它是用户去查磁盘与权限时
         * 唯一的线索——但不能只有它。
         */
        message:
          `扫描工作区的 ${dirname} 目录时出错，本轮没有收录任何产物：${messageOf(error)}。` +
          `请确认该目录可读（例如磁盘空间与访问权限）；下一轮会再扫一次。`,
      });
    }
  });
}

const disposers: Disposer[] = [
  registerRunInterceptor({
    id: 'output-collector',
    /*
     * 座位仍取自 core 那张**公示表**。相对次序不是本包一家的事：收录器排在最外层
     * （`await next()` 之后才扫），看到的必须是这一轮**所有**拦截器跑完之后的目录状态。
     */
    order: RUN_INTERCEPTOR_ORDERS['output-collector'],
    attach: attachOutputCollector,
  }),
];

/** 把本包注册进运行时的东西全部摘掉。**幂等**，给用例用。 */
export function uninstallArtifact(): void {
  for (const off of disposers.splice(0)) {
    off();
  }
  // 「已经提醒过」也是本包挂在运行时上的状态之一：留着它，下一次装起来的第一条
  // 提醒可能被上一次的记忆吃掉。
  announcedSkips = new WeakMap<SessionContext, number>();
}
