/**
 * 失败归因的**措辞那一半**。
 *
 * 与 `facts.ts` / `report.ts` 那一对同一个切法：判定（这是哪一类失败）是可测的纯逻辑，
 * 措辞（该跟用户说什么）是另一件事。分开的理由很实际——改一句中文不该让归因的用例红，
 * 而归因算错的时候，逐字比对文案的用例照样绿。
 *
 * 措辞也留在裸包名这一半（零 Node 依赖）：命令行与桌面要说同一句话，各写一份的下场是
 * 同一台机器上两个客户端教用户去做不同的事。
 *
 * ## 有一段话不在这里
 *
 * 「本机没有可用沙箱后端时该去配什么」**按平台分叉**（Windows 要一个受限令牌启动器、
 * macOS 是 seatbelt、Linux 是 bwrap/Landlock），那段话已经写在宿主的 `sandboxRemedyOf`
 * 里了。本表不重写它，只把 `needsPlatformSandboxRemedy` 立起来让消费者接上去。
 */
import type { FailureCause, RunFailureAttribution } from './attribution.js';

export interface FailureRemedy {
  /**
   * 发生了什么。一句话说清整轮为什么停。
   *
   * **是纯文本，不是 Markdown。** 两个消费者都直接把它摆进一个文本节点，整条链上
   * 没有一处渲染器；写下 `**` 或反引号，用户看到的就是那几个符号本身。要强调就靠
   * 中文本身的语序——这本来也是更好的写法（`test/attribution-report.test.ts` 机检）。
   */
  readonly what: string;
  /** 下一步，**逐条列**。合并成一段话的下场是用户读完仍然不知道先做哪一件。 */
  readonly next: readonly string[];
  /**
   * 下一步还缺按平台分叉的那一段（宿主的 `sandboxRemedyOf`）。
   *
   * 为真时消费者**必须**把那句话接上去：只有本表这几条的话，用户知道"沙箱没起来"
   * 却不知道这台机器上该装什么。
   */
  readonly needsPlatformSandboxRemedy: boolean;
}

interface RemedyEntry {
  readonly what: string;
  readonly next: readonly string[];
  /** 要不要把**原样收到的那个码**接在 `what` 后面（"认不出"的那两档）。 */
  readonly quote?: 'run-error' | 'tool-error';
  readonly platformSandbox?: true;
}

/**
 * 根因 → 说法。写成 `Record<FailureCause, …>`：新增一类根因却忘了给它一句话，
 * 编译当场红。少一格的后果是界面上出现一片空白，而空白不会有人贴堆栈给你。
 */
const REMEDIES: Readonly<Record<FailureCause, RemedyEntry>> = {
  'sandbox-unavailable': {
    what: '本机没有可用的沙箱后端，命令类工具一次都没跑起来，整轮就此终止。',
    next: [
      '这一档不会自动降级成不受限执行：要不受限地跑命令，只能显式选择完全访问模式，而那意味着 agent 能碰工作区之外的东西。',
      '读写文件与按名字 / 按内容查找不经这条接缝，它们不受影响。',
    ],
    platformSandbox: true,
  },
  /*
   * **这一档的前提是「已经在不受限模式下」，所以它不许建议用户去改模式。**
   *
   * 从前这里写着「要不受限地跑，显式选择完全访问模式」——而能走到这一档的人选的
   * 就是它。用户实测拿到的因此是一段自相矛盾的输出：宿主先发一条「这一轮命令不经
   * 沙箱」，紧接着这句话让他去选一个他已经选了的东西。
   *
   * 那个矛盾的根因已经修了（命令工具当时没有 `topos-sandbox` D2 那条「直接启动原
   * 命令行」的分支，见 core 的 `bash-unconfined.test.ts`）。修完之后这一档就成了
   * **不该再出现的东西**：正常装配下没有任何一条路会把不受限策略递进沙箱接缝。
   * 所以这句话现在如实说它是运行时自身的缺陷，而不是把球踢回给用户的设置。
   */
  'sandbox-not-confinable': {
    what: '不受限模式下的命令本该直接启动、根本不经沙箱，可它还是被递进了沙箱接缝并被挡下，一次都没执行。',
    next: [
      '这一档不是你的设置问题：能走到这里，说明这次运行的策略已经是不受限的了，改模式没有用。',
      '正常装配下它不该出现，出现即运行时自身的缺陷——升级到修好这条分支的版本，或把这次运行的时间与会话报上去。',
      '在那之前，读写文件与按名字 / 按内容查找不经这条接缝，那几件事仍然做得了。',
    ],
  },
  'sandbox-enforcement-insufficient': {
    what: '沙箱后端能用，但它给出的强制完整性达不到这次调用要的边界，命令因此一次都没执行。',
    next: [
      '跑一次 topos doctor，看沙箱那一格实际拿到的档位与部署要求的档位；',
      '要么换一个能给出完整强制的后端，要么把这次调用要求的边界降到本机拿得到的那一档。',
    ],
  },
  'sandbox-runner-failure': {
    what: '沙箱运行器自己没起来——命令根本没执行，这与「命令跑了但失败」是两回事。',
    next: [
      '跑一次 topos doctor，看沙箱那一格探针的结论；',
      '确认沙箱后端的二进制还在预期位置，且没有被安全策略拦住。',
    ],
  },
  'tool-launch-failed': {
    what: '进程根本没启动，整轮就此终止。成因几乎只有一个：工作目录不在盘上——工作区或沙箱根被删了 / 挪了 / 所在的盘没挂上。',
    next: [
      '别去查 PATH，这一档从来不是 PATH 的问题。系统这时报的是 spawn 加上某个绝对路径再加上 ENOENT，那句话看着在说「这台机器没有这个命令」，但那个文件通常好端端地在——不存在的是进程的工作目录。',
      '确认这个工作区的目录还在，且路径与配置里那个一字不差；',
      '目录已经没了就重建它，或者把工作区指回正确的路径，再重跑一次。',
    ],
  },
  'tool-execution-impossible': {
    what: '有工具根本没能执行（never-ran），继续问模型没有意义，因此整轮终止；但本端说不出具体是哪一种。',
    quote: 'tool-error',
    next: [
      '重试同一条路不会有任何变化——这一档的定义就是「换个说法再问一遍也是同样的结果」。',
      '跑一次 topos doctor，三项探测里通常有一项当场说得出话；',
      '把上面这句话连同这次的运行标识一起报上来，它是唯一说得清的线索。',
    ],
  },
  'tool-failure-budget-exhausted': {
    what: '命令真的跑了，但反复失败，失败预算耗尽后运行停下来了。',
    next: [
      '这一档与「没跑起来」相反：错误信息是真的，去读工具最后几次的输出；',
      '任务本身不成立（依赖没装、命令不存在、测试本来就是红的）时，先把那件事解决掉再重跑。',
    ],
  },
  'tool-dead-end': {
    what: '同一个失败反复撞了几次，而它是这次运行的固定属性——换路径、换工具、换一种写法都是同样的结果，于是运行被提前停下，没有烧完失败预算。',
    quote: 'tool-error',
    next: [
      '典型的一种是：这次运行是只读的，而模型一直在试着往盘上写东西。要它写文件的话，把本次运行的沙箱模式放到 workspace-write 再重跑；',
      '不打算放开权限，就把任务里「存到某个文件」那类要求去掉——让它把结果直接说出来；',
      '上面这句工具原话说的就是撞的哪一堵墙，它比运行错误码具体。',
    ],
  },
  'model-call-failed': {
    what: '模型调用最终失败，重试与降级都用尽了。',
    next: [
      '跑一次 topos doctor，看端点那一格：地址、密钥、模型三项分别来自哪儿；',
      '环境变量里一个忘了 unset 的配置项长得和没配一模一样，出处那一行就是为这种情况留的。',
    ],
  },
  interrupted: {
    what: '这次运行是被掐掉的，不是失败。',
    next: ['要接着干就重新提一次；', '不是你掐的，就去看是谁掐的——这条归因后面那句话说的就是它。'],
  },
  'max-turns-exhausted': {
    what: '轮数预算用尽，运行在做完之前就停了。',
    next: [
      '把任务拆小，或者调高这次运行的轮数预算；',
      '轮次反复在同一处打转时，先看那几轮到底卡在哪个工具上。',
    ],
  },
  'output-truncated': {
    what: '输出被截断——模型停在长度上限上，话没说完。',
    next: ['让它接着往下说，或者把要它一次性产出的东西拆成几次。'],
  },
  'unrecognized-stop-reason': {
    what: '端点回了一个本端不认识的终止原因。模型确实答完了话，只是它对「为什么停」的说法不在本端的词汇表里。',
    next: [
      '这一档既不算失败也不算成功：答案照收，但别把它当成「跑完了」。',
      '端点原样回的那个字符串留在会话日志的留痕里，兼容端点上这多半是它自己的扩展值。',
    ],
  },
  'unrecognized-run-error': {
    what: '这次运行报了一个本端认不出的错误码。',
    quote: 'run-error',
    next: [
      '这不是猜不出，是如实说认不出：本端只答得出「收到了什么」，答不出「它是什么意思」。',
      '把上面那个码原样报上来；客户端比运行时旧的时候，升级客户端通常就认得了。',
    ],
  },
  'unrecorded-run-error': {
    what: '这次运行失败了，但日志里一个错误码都没有——多半是记账落地之前的老日志，或者收场记录只写了一半。',
    next: [
      '这一档补不回来：当时就没留下，没有任何办法反推。',
      '重跑一次；今天的运行会把结构化的错误码落进日志，那时归因才说得出话。',
    ],
  },
};

/**
 * 把原样收到的码接在 `what` 后面。**没有码时不许留下半句悬着的话。**
 *
 * 引号用「」而不是反引号：这句话进的是纯文本节点，反引号不会变成代码块，只会原样显示。
 *
 * 缺席那一句说的是"没有留下说得清的码"而不是"一个码都没记"：`tool-execution-impossible`
 * 那一档缺席的常见成因是**记了，但没有一个本端认得出、且能确定就是它把整轮掐停的**
 * （见 `attribution.ts` 的 `neverRanCauseOf`），把这两种情形说成同一件事就是在编事实。
 */
function whatOf(entry: RemedyEntry, attribution: RunFailureAttribution): string {
  if (entry.quote === undefined) {
    return entry.what;
  }
  const code = entry.quote === 'run-error' ? attribution.runErrorCode : attribution.toolErrorCode;
  return code === undefined
    ? `${entry.what}（日志里没有留下说得清的码）`
    : `${entry.what}收到的是「${code}」。`;
}

/**
 * 把一条归因说成人话。
 *
 * **只吃归因**：同一类根因换个 `runId`、换个时刻，说的还是同一句话。这条不是巧合，
 * 是这一半存在的理由——判定看码不看文案，措辞看判定不看日志，整条链上没有一处
 * 读得到 `session.notice.message`。
 */
export function failureRemedyOf(attribution: RunFailureAttribution): FailureRemedy {
  const entry = REMEDIES[attribution.cause];
  return {
    what: whatOf(entry, attribution),
    next: entry.next,
    needsPlatformSandboxRemedy: entry.platformSandbox === true,
  };
}
