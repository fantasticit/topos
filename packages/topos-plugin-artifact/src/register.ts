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

import {
  AGENT_TURN_STOPPING,
  type Disposer,
  type SessionContext,
  type WorkspaceContext,
} from '@topos/core';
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
 * **不写"删掉"**：躺在那儿的是**用户自己的东西**（实测那次是一个解压出来的整包），
 * 删是不可逆的；移出去他还留着。
 *
 * **别把理由写成"移出去资料库还看得见"——那是假的**：`topos-host/src/library-rpc.ts`
 * 的 `deliveredStateOf` 问的是 `existsSync(out/<名字>)`，移走与删掉对那一页完全等价，
 * 两种都会让先前收录过的产物从资料库列表里消失（`delivered === false` 不列）。这里
 * 让用户移走的是**不作为产物的那些内容**，先前真正的产物留在原地，因此不受影响。
 *
 * **也不写"重试"**：界面上没有"重试收录"这个动作，收录发生在每一轮末尾。指向一个
 * 不存在的入口比不给下一步更糟。
 */
export function skippedMessageOf(
  dirname: string,
  skipped: { files: number; limit: number },
): string {
  return (
    `工作区的 ${dirname} 目录中有 ${String(skipped.files)} 份文件，` +
    `超过单轮收录上限 ${String(skipped.limit)} 份，本轮未收录任何产物。` +
    `请将不作为产物的内容（例如解压出的整包、依赖目录）移出该目录，下一轮将照常收录。`
  );
}

/**
 * 扫不动那一档对用户说的话。
 *
 * 与跳过那条同一套措辞纪律（`rules/user-facing-copy.md`）：界面正式名称是「产物」，
 * 且必须说得出下一步。**原始错误排在人话后面**——它长这样：
 * `EACCES: permission denied, scandir '…'`。把它摆在"为什么"那一格上就是规则明令
 * 禁止的"拿异常串当解释"；但它是用户去查磁盘与权限时唯一的线索，不能丢。
 *
 * 两条消息都**导出**，是为了让用例守得住这个结构（三段在不在、原始错误排第几），
 * 而不是去钉某一个词——钉词的用例只会让下一次改文案连带改用例。
 */
export function collectFailedMessageOf(dirname: string, error: unknown): string {
  return (
    `扫描工作区的 ${dirname} 目录时出错，本轮没有收录任何产物。` +
    `请确认该目录存在且可读（例如磁盘空间与访问权限），下一轮会再扫一次。` +
    `原始错误：${messageOf(error)}`
  );
}

/**
 * **这条提醒在一条会话里只说一遍，直到情况变了为止。**
 *
 * 收录挂在**每一轮**末尾：目录一天不整理，用户每问一句就多一条黄条，而那本身就是这次
 * 要消灭的那种刷屏。
 *
 * ## 作用域是**会话**，而键必须是它的标识、不是它的对象
 *
 * 这条通知走 `config.events`，那是一个**会话级**出口（宿主把它发给某一条会话的客户端）。
 * 抑制的作用域必须与消息可见的作用域对齐，否则两头都是错的：
 *
 * - 按**工作区**记：同一个工作区里第二条会话**永远看不到这句话**——用户新开一个任务，
 *   交付目录整批不收，屏幕上一个字都没有。子代理更狠：它的事件出口是 `undefined`
 *   （`plugin-subagent/src/child.ts`），子会话却开在**同一个工作区对象**上，于是它先跑完、
 *   先占掉名额、把通知发进空出口，父运行随后被判成"已经说过"。
 * - 按**运行**记等于没有抑制：用户每说一句就是一次新运行。
 *
 * **键不能是 `SessionContext` 对象**（这里的上一版就是，第三轮 review 挖出来的）：桌面
 * 宿主每收到一次提交就 `openSessionContext(...)` 开一个新的会话上下文、跑完 `dispose()`
 * （`topos-host/src/run-driver.ts`）。`WeakMap` 认对象身份，于是同一条会话的第二轮拿到
 * 的是一个全新的键——抑制当场退化成"按运行记"，也就是上一段刚否掉的那一档。命令行那
 * 一侧反而是跨轮持有同一个对象的（`topos-cli/src/commands/runtime-scopes.ts`），所以这
 * 个错误只在桌面端显形，而桌面端正是这个缺陷的实测来源。
 *
 * 所以是**两层**：外层按工作区对象（`WeakMap`——桌面端的工作区上下文是带缓存的
 * `host.workspaceOf`，命令行同样跨轮持有；工作区一释放，挂在它下面的记录跟着走），
 * 内层按**会话标识字符串**（那才是跨轮稳定的东西）。内层留下的是每条超限过的会话一个
 * 短字符串加一个数字，收录恢复正常时当场删掉（{@link forgetSkip}）。进程重启后重新说
 * 一遍——那是新的屏幕，本来就该说。
 *
 * ## 情况变了要重新说
 *
 * 两种「变了」：份数变了（目录真的动过，上一句不再准），以及**收录成功过一次**——那说
 * 明用户已经照着提示整理过了，此后再超限是一件新的事。少了后一条，用户整理干净又灌满
 * 时会得到一片沉默。
 */
const announcedSkips = new WeakMap<WorkspaceContext, Map<string, number>>();

function skipsOf(workspace: WorkspaceContext): Map<string, number> {
  const found = announcedSkips.get(workspace) ?? new Map<string, number>();
  announcedSkips.set(workspace, found);
  return found;
}

function shouldAnnounceSkip(session: SessionContext, files: number): boolean {
  const skips = skipsOf(session.workspace);
  if (skips.get(session.sessionId) === files) {
    return false;
  }
  skips.set(session.sessionId, files);
  return true;
}

/** 这一轮正常收录了：把「已经提醒过」忘掉，下次超限重新说。 */
function forgetSkip(session: SessionContext): void {
  skipsOf(session.workspace).delete(session.sessionId);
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
        message: collectFailedMessageOf(dirname, error),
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
  /*
   * 「已经提醒过」不必在这里清：它挂在**工作区对象**上（`WeakMap`），而摘掉注册之后
   * 那个工作区迟早连同它的记录一起被回收。用例每次开新工作区，也天然互不影响。
   */
}
