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

import { AGENT_TURN_STOPPING, type Disposer } from '@topos/core';
import {
  RUN_INTERCEPTOR_ORDERS,
  registerRunInterceptor,
  type RunInterceptorContext,
} from '@topos/core/extension';

import { collectOutputDir, type DigestCache } from './artifact/collect.js';
import { COLLECT_ROUND_LIMIT, collectLimitedMessageOf } from './artifact/collect-policy.js';
import {
  ARTIFACT_COLLECT_FAILED_CODE,
  ARTIFACT_COLLECT_LIMITED_CODE,
  DEFAULT_OUTPUT_DIRNAME,
  announcedArtifacts,
  artifactConfigOf,
} from './runtime.js';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 扫不动那一档对用户说的话。
 *
 * 措辞纪律（`rules/user-facing-copy.md`）：界面正式名称是「产物」，
 * 且必须说得出下一步。**原始错误排在人话后面**——它长这样：
 * `EACCES: permission denied, scandir '…'`。把它摆在"为什么"那一格上就是规则明令
 * 禁止的"拿异常串当解释"；但它是用户去查磁盘与权限时唯一的线索，不能丢。
 *
 * **导出**是为了让用例守得住这个结构（三段在不在、原始错误排第几），而不是去钉某一个
 * 词——钉词的用例只会让下一次改文案连带改用例。
 */
export function collectFailedMessageOf(dirname: string, error: unknown): string {
  return (
    `扫描工作区的 ${dirname} 目录时出错，本轮没有收录任何产物。` +
    `请确认该目录存在且可读（例如磁盘空间与访问权限），下一轮会再扫一次。` +
    `原始错误：${messageOf(error)}`
  );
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
export function attachOutputCollector({
  run,
  config,
}: RunInterceptorContext): Disposer | undefined {
  const artifacts = artifactConfigOf(config);
  if (artifacts === undefined || artifacts.outputDir === false) {
    return undefined;
  }
  const workspace = run.session.workspace;
  const dirname = artifacts.outputDir ?? DEFAULT_OUTPUT_DIRNAME;
  const dir = path.join(workspace.scope.root, dirname);
  const bus = workspace.process.registry.events;
  /*
   * **摘要缓存按运行持有。**
   *
   * 收录挂在每一个轮次末尾，而它整个在 `runTurn` 的关键路径上：交付目录里躺着多少字节，
   * 每一轮收尾就要重读多少。实测事故是一个目录里躺进了整棵克隆的仓库，于是模型早已把话
   * 说完、运行却几分钟收不了场——相位停在运行中，用户此后发的每一句都被判忙入队，
   * 而队列泵只认排队中的会话，够不着它（`run-queue.ts` 的 `pumpQueuedSessions`）。
   *
   * 作用域是**这一次运行**：闭包随收录器一起被回收，不留一张跨运行只增不减的表。
   * 判据是文件的尺寸与修改时刻，因此外部改动照样重收（见 `CollectedDigest`）。
   */
  const digests: DigestCache = new Map();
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
      const outcome = await collectOutputDir({
        digests,
        // 收录到的每一件都要上线：宣告接在资料库的发布口上，两条产生路径共用。
        library: announcedArtifacts(run, config),
        fs: workspace.process.workspaceFs,
        dir,
        origin: { sessionId: payload.sessionId, runId: payload.runId },
      });
      /*
       * **收满即停要说出来。**
       *
       * 静默少收几份的形态是：用户在资料库里数不齐，只能以为那几份根本没生成，
       * 而没有任何一处说得出为什么（`rules/user-facing-copy.md` 明令禁止）。
       *
       * **不做"一条会话只说一遍"的抑制。** 那道抑制被独立 review 挖出过三次错
       * （按工作区记会让第二条会话一个字都看不到、按运行记等于没抑制、拿会话对象
       * 当键在桌面端每轮都是新键——全文在 `topos-artifact-collect-guard` 的 D3b）。
       * 而这条通知每一轮说的是**新的事实**（这一轮又剩下几份没收），本身不是重复。
       */
      if (outcome.skipped > 0) {
        config.events?.({
          type: 'notice',
          level: 'warn',
          code: ARTIFACT_COLLECT_LIMITED_CODE,
          message: collectLimitedMessageOf(dirname, COLLECT_ROUND_LIMIT, outcome.skipped),
        });
      }
    } catch (error) {
      config.events?.({
        type: 'notice',
        level: 'warn',
        code: ARTIFACT_COLLECT_FAILED_CODE,
        message: collectFailedMessageOf(dirname, error),
      });
    }
  });
}

export const ARTIFACT_RUN_INTERCEPTOR = Object.freeze({
  id: 'output-collector',
  /*
   * 座位仍取自 core 那张**公示表**。相对次序不是本包一家的事：收录器排在最外层
   * （`await next()` 之后才扫），看到的必须是这一轮**所有**拦截器跑完之后的目录状态。
   */
  order: RUN_INTERCEPTOR_ORDERS['output-collector'],
  attach: attachOutputCollector,
});

const disposers: Disposer[] = [registerRunInterceptor(ARTIFACT_RUN_INTERCEPTOR)];

/** 把本包注册进运行时的东西全部摘掉。**幂等**，给用例用。 */
export function uninstallArtifact(): void {
  for (const off of disposers.splice(0)) {
    off();
  }
}
