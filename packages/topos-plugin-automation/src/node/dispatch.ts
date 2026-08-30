/**
 * 把一次到点的触发**真的交出去执行**：开一条会话，把任务的提示词提交进去。
 *
 * 这是 `loop.ts` 与 `ToposHost` 之间那条接缝的唯一实现。摆在自己的文件里而不是
 * 写进 `main.ts`，有两条理由：`main.ts` 不在覆盖率的尺子上（`vitest.config.ts` 明写
 * 排除它），塞进去的判断没有任何用例会碰；而这一层要判的东西不止一句转发——
 * 会话标识怎么定、没绑工作区时说什么，两件都需要用例钉住。
 *
 * ## 一、会话标识从「任务 + 窗口」推出来，不是随机的
 *
 * `auto-<taskId>-<窗口起点>` 与 `idempotencyKeyOf` 取的是同一对坐标，于是它
 * **天然幂等**：同一个窗口重复交付会落回同一条会话，而不是每次刷出一条新的。
 * 随机标识的备选在正常路径上看不出区别，只在重试那一刻现形——那时用户会看到
 * 两条内容一模一样的会话，且没有任何一处说得出它们是同一次触发。
 *
 * 两段坐标都在 `SAFE_ID`（`types.ts`）划出的字符集里，拼出来的标识既当得了会话锁的
 * 键，也当得了事件流的 id——两边的交集本来就是 `SAFE_ID` 被定得比流 id 更严的原因。
 *
 * ## 二、一次触发一条会话，不往同一条里追加
 *
 * 每天九点的晨报追加进同一条会话的话，上下文会一天天涨到装不下，而"这次跑了什么"
 * 也再也分不开。一条一次是审计上唯一说得清的形态。
 *
 * ## 三、`approvedMode` 直接就是沙箱档位，中间没有转换
 *
 * `AutomationApprovedMode` 是 `SandboxOption` 的真子集（`danger-full-access` 在任务
 * 文档解析层就被拒了，理由写在 `types.ts` 的 `AUTOMATION_APPROVED_MODES` 上）。
 * 于是这里**不写映射函数**：写一个只会给"哪一档对哪一档"这件已经由类型答完的事
 * 再开一个出错的机会，而那种错是静默的。
 */
import { parseUnattendedPreapproval, type UnattendedPreapproval } from '@topos/core';

import type { ScheduleWindow } from '../schedule.js';
import type { AutomationApprovedMode, AutomationTask } from '../types.js';

import { AutomationControlError } from './control.js';
import type { RunOutcomeWatcher } from './outcome.js';

export interface AutomationAgentHost {
  createSession(sessionId: string, workspaceId: string): Promise<unknown>;
  prepareAssetSelection?(
    workspaceId: string,
    sessionId: string,
    summon: NonNullable<AutomationTask['summon']>,
  ): Promise<void>;
  submit(
    sessionId: string,
    prompt: string,
    mode: AutomationApprovedMode,
    modelProfileId: string | undefined,
    preapproval: UnattendedPreapproval,
  ): Promise<unknown>;
}

/** 会话标识那一段前缀。**与手工新建的会话分得开**，界面据它认得出这是自动触发的。 */
const AUTOMATION_SESSION_PREFIX = 'auto';

export function automationSessionIdOf(taskId: string, windowStartEpochMs: number): string {
  return `${AUTOMATION_SESSION_PREFIX}-${taskId}-${windowStartEpochMs}`;
}

/** 一条会话是**哪条定时任务的哪一次触发**。 */
export interface AutomationSessionRef {
  readonly taskId: string;
  readonly windowStartEpochMs: number;
}

/**
 * 上面那个的**反解**：一条会话标识是不是某次触发开出来的，是的话它是哪一次。
 *
 * ## 谁要它，为什么必须摆在这里
 *
 * 导出诊断信息要拿它做两件事：给清单里的会话标上"由哪条定时任务触发"，以及在用户
 * 勾中一条定时任务时把它每一次运行的会话一并带走。两件都得认得出这个格式，而格式
 * **只在这个文件里定义一次**——抄一份到别处的下场是改格式那天两端悄悄不认，
 * 症状只是"导出的包里少了会话"，没有任何东西会报错。
 *
 * ## 为什么从右边切一刀，而不是从左边数第二段
 *
 * `taskId` 里允许有 `-`（`task-doc.ts` 的 `assertId` 放行字母数字与 `. _ -`），
 * 从左边切会把 `daily-report` 切成 `daily`。而末段是这个模块自己拼上去的纯数字，
 * 从右边那一刀永远切得准：真正的歧义要求 `taskId` 自己以 `-<纯数字>` 结尾**且**
 * 剩下那截仍是合法标识——`auto-my-1-100` 只能读成 (`my-1`, 100)，因为另一种读法
 * 会让窗口起点变成 `1-100`，那不是数字。
 *
 * ## 认不出来即 `undefined`
 *
 * 用户完全可以手工开一条就叫 `auto-x-1` 的会话（`SESSION_ID` 放行）。把它当成一次
 * 触发的后果是清单上凭空多出一行「由定时任务 x 触发」，指向一条根本不存在的任务。
 * 因此这个函数只回答"格式对得上吗"，**对不对得上一条真任务由调用方去核**。
 */
export function automationRefOfSessionId(sessionId: string): AutomationSessionRef | undefined {
  const head = `${AUTOMATION_SESSION_PREFIX}-`;
  if (!sessionId.startsWith(head)) {
    return undefined;
  }
  const rest = sessionId.slice(head.length);
  const cut = rest.lastIndexOf('-');
  // 切不出两截即中间那段任务标识是空的，不是一次触发。
  if (cut <= 0) {
    return undefined;
  }
  const tail = rest.slice(cut + 1);
  if (!/^\d+$/.test(tail)) {
    return undefined;
  }
  return { taskId: rest.slice(0, cut), windowStartEpochMs: Number(tail) };
}

/**
 * 没绑工作区时抛的那一条。
 *
 * **不猜一个工作区**：后台服务起来时没有"当前选中的工作区"这回事（那是界面的状态），
 * 而随手挑一个的后果是任务在用户没预期的目录里改文件——一次静默的越界。
 *
 * 三段式，且第三段指得到界面上真实存在的位置。
 */
function missingWorkspace(task: AutomationTask): AutomationControlError {
  return new AutomationControlError(
    'AUTOMATION_TASK_NO_WORKSPACE',
    `定时任务「${task.name}」未指定工作区，因此本次触发无法执行。` +
      '自动执行不会自行选择工作区，否则任务可能在您未预期的目录中运行。' +
      '请在「定时任务」中打开该任务，为它指定一个工作区后重新保存。',
    -32602,
  );
}

/**
 * 这条任务的**预先批准**。
 *
 * ## 为什么必须走 `parseUnattendedPreapproval`，不许自己拼一个对象
 *
 * 那道闸是 fail-closed 的，且它挡的三样在这里都是活的：拒 `danger-full-access`
 * （无人值守时没有人能当场点头，而那一档**不经沙箱接缝**，沿途一个断言都不会响）、
 * 拒未知类别、拒 `delete.bulk`。自己拼一个对象等于把这三道判定一起绕过去，
 * 而绕过去之后**运行期没有任何一处会报错**——那三道闸只在解析的那一刻说话。
 *
 * 编译期今天补上了这一格：`UnattendedPreapproval` 带一个不转出的品牌字段，拼出来的
 * 对象字面量赋不进这个返回类型。**它挡的是手滑，不是恶意**——一句 `as` 仍然绕得过去，
 * 但那句 `as` 是 grep 得到的，而一个字面量在源码里与合法构造长得一模一样。
 *
 * ## 放行类别为什么是空的
 *
 * 这一格的语义是「无人可问时，哪些边界穿越仍然放行」。任务文档里**没有**这一格，
 * 界面上也没有让用户选它的地方——凭空替他放行任何一类，等于替一个不在场的人做决定。
 * 于是空表：边界穿越照旧停住（与今天一字不差），而这份预批准买到的是另外两件事——
 * 可写集合收窄（主目录进不来），以及模式来源如实记成「预先批准」。
 *
 * 哪天任务文档真的长出这一格，它从这里读，判定仍在同一道闸上。
 */
function preapprovalOf(task: AutomationTask): UnattendedPreapproval {
  try {
    return parseUnattendedPreapproval({
      approvedMode: task.approvedMode,
      allowedViolations: [],
    });
  } catch (error: unknown) {
    throw badPreapproval(task, error);
  }
}

/**
 * 解析层那几句话的**第三段**，由宿主补。
 *
 * core 只说「发生了什么 / 为什么」，理由写在 `@topos/core` 的 `PreapprovalError` 上：
 * 它是领域无关的地基，不知道自己长在哪个宿主里，而「请在「定时任务」中……」这句话
 * 在命令行那个组合根上指的是一个根本不存在的页面。**这里是唯一一个既显示那句话、
 * 又认识自己界面的地方**，所以第三段落在这儿。
 *
 * 两级都写全（打开任务改一格；改不回来就删了重建），因为走到这里的成因不止一种：
 * 档位不认识时改那一格就够，而一份形状就不对的配置在界面上没有对应的格子可改。
 * 位置名以界面上的原名为准，与同文件 `missingWorkspace` 那句同源。
 */
export const PREAPPROVAL_REMEDY =
  '请在「定时任务」中打开该任务，重新选择它的「执行权限」后保存；' +
  '若保存后仍然如此，请删除该任务并重新创建。';

/**
 * 预先批准配置有误时抛的那一条。
 *
 * **把 core 那句原样带上**，与 `loop.ts` 的 `failedDetail` 同一条理由：这一层不认识
 * 到底是哪一格配坏了，自己概括一句只会把唯一说得清的那句话丢掉。任务名点出来——
 * 运行记录里同时躺着好几条失败时，那是用户唯一对得上号的东西。
 *
 * `rpcCode` 取 `-32602`（无效参数），与 `missingWorkspace` 同一档：这是**这份配置
 * 有误**，不是一次运行故障，宿主与界面据它决定该让用户去改，而不是重试。
 */
function badPreapproval(task: AutomationTask, cause: unknown): AutomationControlError {
  const reason = cause instanceof Error ? cause.message : String(cause);
  return new AutomationControlError(
    'AUTOMATION_TASK_BAD_PREAPPROVAL',
    `定时任务「${task.name}」的「执行权限」配置无法采信，因此本次触发无法执行。${reason}${PREAPPROVAL_REMEDY}`,
    -32602,
    { cause },
  );
}

/**
 * 造一个交付函数。
 *
 * **返回的 promise 由 `loop.ts` 决定要不要等**——按那边文件头第一条，它不等：
 * 一次两小时的运行不许占住调度的一拍。这里因此一路 `await` 到 `host.submit`
 * 返回为止（也就是"这次提交被受理了"），再往后的事归执行那一侧。
 */
export function createAutomationDispatch(
  host: AutomationAgentHost,
  /**
   * 盯结局的那一位。**不给即不盯**——命令行与一部分用例这条路上没有结局回写这回事，
   * 而缺省一个都不接、不接的结果是明确的降级（运行记录停在"已提交"）而不是错误，
   * 与 `preview.seam` 同一个路子。
   */
  outcomes?: Pick<RunOutcomeWatcher, 'expect' | 'forget'> | undefined,
) {
  return async (task: AutomationTask, window: ScheduleWindow): Promise<void> => {
    const workspaceId = task.workspaceId;
    if (workspaceId === undefined || workspaceId.trim() === '') {
      throw missingWorkspace(task);
    }
    const sessionId = automationSessionIdOf(task.taskId, window.startEpochMs);
    await host.createSession(sessionId, workspaceId);
    /*
     * **召唤要落在提交之前。**
     *
     * 装配那一侧是在运行起来的时候读这条会话带着谁的（`run-wiring.ts` 的
     * `readSessionSummon`），落晚了就等于没落——这一次仍以默认 agent 跑完，而
     * 沿途一句话都不说。这正是本仓被点名过的那个形状：界面上配了，运行时静默不理。
     *
     * 两步都走产线那一对函数，**不自己拼**：`assertSummonable` 认的是这台机器上
     * 装着的专家包与这个工作区的团队目录，`applySummon` 保证"先留痕、再落状态"
     * 那个顺序。绕开任何一个都会得到一条与手动召唤不等价的路径，而不等价的地方
     * 只在出错时才现形。
     */
    if (task.summon !== undefined) {
      if (host.prepareAssetSelection === undefined) {
        throw new AutomationControlError(
          'AUTOMATION_SUMMON_UNAVAILABLE',
          `定时任务「${task.name}」要求召唤预设角色，但当前宿主没有提供这项能力。` +
            '请打开该任务清除召唤设置后保存，或安装提供该角色的插件后重新启动后台服务。',
          -32602,
        );
      }
      await host.prepareAssetSelection(workspaceId, sessionId, task.summon);
    }
    /*
     * **盯上它要排在提交之前。**
     *
     * `emitStatus` 是同步派发的，而一次运行可以在 `submit` 返回之前就跑完（假 driver、
     * 或者一次当场失败的运行）。排在后面就是一个真实的竞态：那条 `idle` 已经发过了，
     * 再盯就永远等不到——记录停在"已提交"，而它其实早就结束了。
     */
    outcomes?.expect(sessionId, task, window.idempotencyKey);
    try {
      await host.submit(
        sessionId,
        task.prompt,
        // 真子集，见文件头第三条：这里不做转换，由编译器保证两边是同一套词。
        task.approvedMode,
        task.modelProfileId,
        /*
         * **这一格就是"无人值守"与"有人在场"的分界。** 少了它，这次运行与用户手动
         * 提交的一次运行在策略上一字不差——也就是整个主目录可写
         * （`run-driver.ts` 的 `extraWritableRoots`）。见 `preapprovalOf`。
         */
        preapprovalOf(task),
      );
    } catch (error: unknown) {
      // 提交本身没成：结局由调用方另记一条失败，这里别留一个永远等不到的盯梢。
      outcomes?.forget(sessionId);
      throw error;
    }
  };
}
