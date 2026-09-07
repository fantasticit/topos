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
    // 「本机没有」是术语表明令禁止的写法（`rules/user-facing-copy.md`），改「当前不可用」。
    what: '当前没有可用的沙箱后端，命令类工具一次都未能执行，本轮运行因此终止。',
    next: [
      '本档不会自动降级为不受限执行。如需在不受沙箱约束的情况下执行命令，只能显式选择完全访问模式，而该模式下模型可以访问工作区之外的文件。',
      '读写文件、按名称或按内容检索不经过沙箱，这几项不受影响。',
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
    what: '不受限模式下的命令本应直接启动、不经过沙箱，但它仍被送入沙箱并被拦下，一次都未执行。',
    next: [
      '这不是您的设置问题：能进入本档，说明本次运行的策略已经是不受限的，更改权限模式不会有帮助。',
      '正常装配下本档不应出现，出现即运行时自身的缺陷。请升级到修复该问题的版本；在此之前，同一条路径每次都会是同样的结果，重试没有意义。',
      '在此之前，读写文件、按名称或按内容检索不经过沙箱，这几项仍然可用。',
    ],
  },
  'sandbox-enforcement-insufficient': {
    what: '沙箱后端可用，但它提供的强制完整性达不到本次调用要求的边界，命令因此一次都未执行。',
    next: [
      '运行一次环境自检（桌面端在「设置 → 诊断」，命令行为 topos doctor），查看沙箱一项实际提供的档位与部署要求的档位；',
      '随后请更换一个能提供完整强制的后端，或将本次调用要求的边界降到本机可提供的档位。',
    ],
  },
  'sandbox-runner-failure': {
    what: '沙箱运行器未能启动，命令根本没有执行——这与「命令已执行但失败」是两回事。',
    next: [
      '运行一次环境自检（桌面端在「设置 → 诊断」，命令行为 topos doctor），查看沙箱一项的探测结论；',
      '确认沙箱后端的可执行文件仍在预期位置，且未被安全策略拦截。',
    ],
  },
  'tool-launch-failed': {
    what: '进程未能启动，本轮运行因此终止。成因几乎只有一种：工作目录不存在——工作区或沙箱根目录被删除、被移动，或其所在磁盘未挂载。',
    next: [
      '无需排查 PATH，本档从来不是 PATH 的问题。系统此时报告的是 spawn 加某个绝对路径再加 ENOENT，看起来像在说「本机没有该命令」，但该文件通常完好存在——不存在的是进程的工作目录。',
      '确认该工作区目录仍然存在，且路径与配置中的完全一致；',
      '目录已不存在时请重建它，或将工作区指回正确路径，然后重新运行。',
    ],
  },
  'approval-target-changed': {
    what: '审批完成后，系统重新解析出的实际目标已发生变化。旧授权没有被用于新目标，工具一次都未执行。',
    quote: 'tool-error',
    next: [
      '检查目标路径是否被软链接、挂载点或并发配置变更替换；',
      '确认当前目标符合预期后重新发起调用，并针对重新解析出的范围完成审批。',
    ],
  },
  'tool-execution-impossible': {
    what: '有工具根本未能执行，继续询问模型没有意义，本轮因此终止；但本客户端无法判断具体属于哪一种。',
    quote: 'tool-error',
    next: [
      '重试同一条路径不会有任何变化——本档的定义就是「换一种说法再问一遍也是同样的结果」。',
      '运行一次环境自检（桌面端在「设置 → 诊断」，命令行为 topos doctor），三项探测中通常有一项能直接给出结论；',
      '上面那句原始错误是目前唯一明确的线索。请回放本次会话（桌面端在「设置 → 诊断 → 对话回放」，命令行为 topos replay <会话标识>），在那里可以看到它出现在哪一步、前后各做了什么。',
    ],
  },
  'tool-failure-budget-exhausted': {
    what: '命令确实执行了，但反复失败，失败预算耗尽后运行停止。',
    next: [
      '本档与「未能启动」相反：错误信息是真实的，请查看工具最后几次的输出；',
      '若任务本身不成立（依赖未安装、命令不存在、测试原本就未通过），请先解决该问题再重新运行。',
    ],
  },
  'tool-dead-end': {
    what: '同一个失败反复出现，且它是本次运行的固定属性——更换路径、更换工具、更换写法都是同样的结果，运行因此提前停止，并未耗尽失败预算。',
    quote: 'tool-error',
    next: [
      '一种典型情形是：本次运行为只读，而模型持续尝试写入文件。若需要它写文件，请将本次运行的权限模式从只读改为允许在工作区内写入，然后重新运行；',
      '若不打算放开权限，请从任务中去掉「保存到某个文件」一类要求，让它直接给出结果；',
      '上面引用的工具原始错误说明了具体触及的是哪一项限制，它比运行错误码更具体。',
    ],
  },
  'model-call-failed': {
    what: '模型调用最终失败，重试与降级均已用尽。',
    next: [
      '运行一次环境自检（桌面端在「设置 → 诊断」，命令行为 topos doctor），查看端点一项：地址、密钥、模型三者分别来自何处；',
      '环境变量中一个忘记清除的配置项，表现与未配置完全相同，出处那一行正是为这种情况准备的。',
    ],
  },
  interrupted: {
    what: '本次运行是被中止的，不是失败。',
    next: [
      '如需继续，请重新提交一次；',
      '若不是您本人中止的，请查看中止来源——本条归因后面一行给出了它。',
    ],
  },
  'max-turns-exhausted': {
    what: '轮数预算已用尽，运行在完成之前停止。',
    next: [
      '请将任务拆小，或调高本次运行的轮数预算；',
      '若多轮反复停留在同一处，请先查看这几轮卡在哪个工具上。',
    ],
  },
  'output-truncated': {
    what: '输出被截断——模型停在长度上限上，内容尚未说完。',
    next: ['请让它继续输出，或将需要一次性产出的内容拆成多次。'],
  },
  'unrecognized-stop-reason': {
    what: '端点返回了一个本客户端不认识的终止原因。模型确实已经作答，只是它对「为何停止」的说法不在本客户端的词汇表内。',
    next: [
      '本档既不算失败也不算成功：答案可以采用，但不应视为「已完成」。',
      '端点原样返回的那个字符串已留存在会话日志中；在兼容端点上，它多半是该端点自有的扩展值。',
    ],
  },
  'unrecognized-run-error': {
    what: '本次运行报告了一个本客户端无法识别的错误码。',
    quote: 'run-error',
    next: [
      '这不是无法推断，而是如实说明无法识别：本客户端只能说明收到了什么，无法说明它意味着什么。',
      '若客户端版本低于运行时，升级客户端通常即可识别该错误码。该码已原样留在会话日志中，回放本次会话（桌面端在「设置 → 诊断 → 对话回放」，命令行为 topos replay <会话标识>）可随时复查，不会因为没有当场记下而丢失。',
    ],
  },
  'unrecorded-run-error': {
    what: '本次运行失败，但日志中没有任何错误码——多半是记账落地之前的旧日志，或收场记录只写入了一半。',
    next: [
      '本档无法补全：当时就未留存，没有任何办法反推。',
      '请重新运行一次；当前版本会将结构化的错误码写入日志，届时归因才能给出结论。',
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
    ? `${entry.what}（日志中没有留下可识别的错误码）`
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
