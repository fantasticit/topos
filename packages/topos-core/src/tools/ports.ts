/**
 * 工具面消费外部能力的**端口**。
 *
 * 本目录不 import `node:fs`、也不 import `node:child_process`（前者由包级 ESLint
 * 强制，后者是同一条纪律的自觉延伸）：把「碰盘」「起进程」做成端口，
 * 「这台机器上文件读不了」「运行器起不来」这类形态在单测里才可确定地复现，
 * 而不必去找一台真有那个毛病的机器。生产实现在 `src/node/`。
 */

/** 目录枚举的一项。**只描述普通文件**：目录本身不是可交付的东西。 */
export interface WorkspaceFileEntry {
  /** 绝对路径。 */
  readonly path: string;
  readonly bytes: number;
  /** 最后修改时刻（epoch 毫秒）。 */
  readonly modifiedAt: number;
}

/** 工作区文件访问。**路径一律是已过边界判定的绝对路径**——本端口不做任何检查。 */
export interface WorkspaceFs {
  /** 按 UTF-8 读取；不存在或是目录时抛错。 */
  readFile(absolutePath: string): Promise<string>;
  /** 按 UTF-8 写入，父目录不存在时自动创建。 */
  writeFile(absolutePath: string, contents: string): Promise<void>;
  exists(absolutePath: string): Promise<boolean>;
  /**
   * 按字节读取。
   *
   * 与 `readFile` 分成两个方法而不是加一个编码参数：产物快照要求**逐字节一致**，
   * 而 UTF-8 往返会把任何非法字节序列换成替换字符——一个压缩包经这条路进来，
   * 出去时就不再是原来那个压缩包了，且没有任何一处会报错。
   */
  readBytes(absolutePath: string): Promise<Uint8Array>;
  /** 按字节写入，父目录不存在时自动创建。理由同 `readBytes`。 */
  writeBytes(absolutePath: string, content: Uint8Array): Promise<void>;
  /**
   * 递归枚举目录下的**普通文件**，按路径升序。目录不存在返回空数组——
   * 「约定输出目录还没被用过」是正常状态，不是异常。
   *
   * 不跟随符号链接：一条指向工作区之外的链接会让枚举悄悄越界，
   * 而枚举的结果紧接着就要被当作交付物收录。
   */
  listFiles(absoluteDir: string): Promise<readonly WorkspaceFileEntry[]>;
}

export interface ProcessRunRequest {
  /** **确切的 argv**，不是 shell 字符串。第一项是程序名。 */
  readonly argv: readonly string[];
  readonly cwd: string;
  /**
   * 子进程的**完整**环境变量表。端口原样下发，**不与宿主进程的环境合并**——
   * 合并等于把宿主的一切（含凭证）默认交给受限进程，那是一条谁都不会注意到的
   * 泄漏路径（`topos-sandbox` D10：凭证永不进入 agent 环境）。
   */
  readonly env: Readonly<Record<string, string>>;
  /** 墙钟上限；超时后进程被收走，`timedOut` 为真。 */
  readonly timeoutMs: number;
  /** 单路输出的字节上限；超出即杀掉进程并置 `outputTruncated`。缺省由实现决定。 */
  readonly maxOutputBytes?: number | undefined;
  /**
   * 中止通道。中止后进程被立即收走，结局与超时同形（`exitCode` 为空、带信号），
   * 但 `timedOut` 为假——两者必须分得开：超时是"跑太久"，中止是"有人叫停"，
   * 前者该让模型换个更快的做法，后者不该让它以为自己写的命令有问题。
   *
   * **可选是有意的**：既有调用方（`Bash` / `Glob` / `Grep`）都是跑到结束的一次性调用，
   * 不给即行为一字不变。要它的是后台作业——「取消后进程真的没了」是那条路的硬要求，
   * 而不是把工作项标成已取消、进程继续在那儿烧 CPU。
   */
  readonly signal?: AbortSignal | undefined;
  /**
   * 输出增量回调：**边跑边交付**，两路输出都进这里。不给即只在结束时一次性返回全文。
   *
   * 可选是有意的：`Glob` / `Grep` 那条路径要的是完整结果，边跑边回调对它们没有意义；
   * 而对 `Bash` 那条路径，"等结束才有输出"意味着一条跑几分钟的命令全程静默。
   *
   * **不做节流**：实现按读到的分片如实回调，合并与限频由调用方决定。
   */
  readonly onOutput?: ((chunk: string) => void) | undefined;
}

export interface ProcessRunResult {
  /** 被信号杀死或根本没起来时为 `null`。 */
  readonly exitCode: number | null;
  readonly signal?: string | null | undefined;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  /** 输出撞上上限、进程被提前收走。此时留下的是前缀，**不是全文**。 */
  readonly outputTruncated: boolean;
  /** 进程根本没 spawn 起来时的原因；起来了就没有这个字段。 */
  readonly spawnError?: string | undefined;
}

/**
 * 子进程执行端口。
 *
 * **它不做包装**：`Bash` 先经沙箱接缝把 argv 包装好再交给它，`Glob` / `Grep` 直接
 * 用原 argv——两条路径共用同一个端口，但只有前者穿过沙箱。这正是 design D5
 * 「查找工具不经沙箱化 shell」的落点：接缝分不分开是**调用点**的事，
 * 不该由端口自己判断该不该包装。
 */
export interface ProcessRunner {
  run(request: ProcessRunRequest): Promise<ProcessRunResult>;
}

/** 技能正文的来源。技能是什么、放在哪，由宿主决定；工具只负责按名取。 */
export interface SkillSource {
  /** 取技能正文；没有这个名字时返回 `null`——「没有」是正常状态，不是异常。 */
  load(name: string): Promise<string | null>;
  /** 已登记的技能名，用于未知名时给出可读的可选项。 */
  list(): Promise<readonly string[]>;
}

/**
 * **视觉接缝**：把一张图交给"能看图的那个东西"，回一段文字。
 *
 * 为什么是接缝而不是内置一个端点：视觉模型的选择、成本与隐私边界是**部署方与用户的
 * 决定**——把哪张截图发给谁，不该由运行时替他默认同意。core 只声明"这里要一个能看图
 * 的东西"，谁来当它由组合根说了算（与 `sandbox` / `llm` 同一条纪律）。
 *
 * 只收字节与媒体类型，**不收路径**：它不该认识工作区，也不该有第二次机会去读盘——
 * 边界判定已经在工具那一侧做完了。
 */
export interface VisionSeam {
  describe(input: {
    readonly bytes: Uint8Array;
    readonly mediaType: string;
    /** 模型这次具体想问什么。不给就是"这是什么"。 */
    readonly question?: string | undefined;
  }): Promise<string>;
}
