/**
 * `topos doctor`（tasks 5.5，design D2）。
 *
 * design 把它列为**必需**，理由很具体：沙箱的可用后端与**强制完整性**随主机而变，
 * 用户必须能一眼看到自己这台机器上实际拿到的是哪一档。一个报告"沙箱已启用"
 * 却不说是 `full` 还是 `partial` 的自检，比没有自检更糟——它让人以为自己受保护。
 *
 * ## 本文件现在只剩两件事
 *
 * **探测与措辞都搬去了 `@topos/doctor`**（`topos-observability` design D5）。原因写在
 * 那个包的注释里，一句话：桌面端一行也用不上住在命令行包里的探测，而两处各写一遍
 * 的下场是「自检说 partial 而归档说 full」——最能误导人的那种不一致。
 *
 * 留在这里的是**这个宿主自己的那两件事**：
 *
 *  1. **设置解析**。命令行的配置来自环境变量 + 配置文件（`loadSettings`），桌面的
 *     来自 `config.json` 的模型档案。两边不可能共用，也不需要共用——共用的是探测，
 *     而探测函数只接受已解析好的输入。
 *  2. **退出码与那一行版本抬头**。退出码是命令行的对外契约，界面上没有对应物。
 */
import { doctorReportLines, doctorVerdict } from '@topos/doctor';
import type { DoctorFacts, DoctorVerdict, EndpointFacts, SandboxFacts } from '@topos/doctor';
import { probeDoctor, probeSandbox } from '@topos/doctor/node';
import type { EndpointProbe } from '@topos/doctor/node';

import { EXIT_CODES } from '../exit-codes.js';
import { CLI_VERSION, runtimeFacts } from '../version.js';

import { readConfig, type EnvTable } from './config.js';
import { bootCliKernelPlugins, openProcess } from './runtime.js';
import { loadSettings, resolveHome } from './settings.js';
import type { CliIo } from '../cli.js';

/**
 * 事实与探针类型**原样转出**。
 *
 * 本包的公开面（`commands/index.ts`、`report/types.ts`、`dispatch.ts`）从前引的就是
 * 这里；换成让每个调用点各自去引 `@topos/doctor`，等于为了一次搬家把无关文件全动一遍。
 */
export type { DoctorFacts, EndpointFacts, SandboxFacts, EndpointProbe };

export interface DoctorDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  readonly probeEndpoint?: EndpointProbe;
  readonly timeoutMs?: number;
  /** 用户主目录（引导文件的落点）。**测试注入的就是它**。 */
  readonly homedir?: string;
}

/**
 * 沙箱事实。**现场导出（`topos report`）与自检共用这一个入口**——design D5 点名要
 * 后端名与执行完整性，而两处各算一遍正是不一致的来路。
 *
 * 这里只做命令行这一侧的解析：完整性要求只来自环境变量（它是一句关于**这次部署**
 * 的话，不进落盘设置），但数据根仍要认引导文件——否则自检探的是另一棵目录树里的沙箱。
 * 真正的探测在 `@topos/doctor/node`。
 */
export function collectSandboxFacts(env: EnvTable, homedir?: string): SandboxFacts {
  const config = readConfig(env);
  const runtime = openProcess({ home: resolveHome(env, { homedir }), homedir, env });
  try {
    return probeSandbox({
      sandbox: runtime.sandbox,
      workspaceRoot: runtime.home,
      required: config.requiredEnforcement,
    });
  } finally {
    runtime.dispose();
  }
}

export async function collectDoctorFacts(deps: DoctorDeps): Promise<DoctorFacts> {
  // 一份设置，三项事实共用。各读各的话，端点那一项报的可能来自配置文件，
  // 而技能那一项去的是另一个工作区——两句都对，合起来解释不通。
  const config = await loadSettings(deps.env, { homedir: deps.homedir });
  // 同理，**一份运行时**：沙箱与技能必须探同一棵目录树。
  const runtime = openProcess({
    home: resolveHome(deps.env, { homedir: deps.homedir }),
    homedir: deps.homedir,
    env: deps.env,
  });
  const plugins = await bootCliKernelPlugins(runtime, { env: deps.env, isTty: false });
  try {
    const facts = await probeDoctor({
      runtime,
      userId: config.userId,
      // 工作区取的是**解析后的那一个**（环境变量 > `ws use` 选中项 > 内置默认）。
      // 少了这一层，自检报的是另一个工作区的技能。
      workspaceId: config.workspaceId,
      requiredEnforcement: config.requiredEnforcement,
      endpoint: {
        baseUrl: config.endpoint?.baseUrl,
        missing: config.missing,
        sources: config.sources,
      },
      probeEndpoint: deps.probeEndpoint,
      timeoutMs: deps.timeoutMs,
    });
    const diagnostics: Record<string, unknown> = {};
    for (const { pluginId, contribution } of plugins.diagnostics) {
      if (contribution.collect === undefined) {
        continue;
      }
      try {
        diagnostics[`${pluginId}:${contribution.id}`] = await contribution.collect({
          process: runtime,
          adapters: { host: { userId: config.userId, selectedWorkspaceId: config.workspaceId } },
        });
      } catch (error: unknown) {
        diagnostics[`${pluginId}:${contribution.id}`] = { error: String(error) };
      }
    }
    return { ...facts, plugins: diagnostics };
  } finally {
    try {
      await plugins.dispose();
    } finally {
      runtime.dispose();
    }
  }
}

export function formatDoctor(facts: DoctorFacts): string {
  const runtime = runtimeFacts();
  return [
    `topos ${CLI_VERSION} · Node ${runtime.nodeVersion} · ${runtime.platform}/${runtime.arch}`,
    ...doctorReportLines(facts),
  ].join('\n');
}

/**
 * 退出码。
 *
 * 自检报出问题时**不返回 0**：脚本要能据它拦住一次注定跑不动的部署。
 * 优先级（沙箱 > 配置 > 连通性）是**结论**，归 `@topos/doctor` 的 `doctorVerdict`；
 * 这里只把结论翻成本宿主的码——界面上没有退出码，那才是命令行独有的那一层。
 */
const EXIT_BY_VERDICT: Readonly<Record<DoctorVerdict, number>> = {
  ok: EXIT_CODES.OK,
  'sandbox-unavailable': EXIT_CODES.SANDBOX_UNAVAILABLE,
  'endpoint-unconfigured': EXIT_CODES.USAGE,
  'endpoint-unreachable': EXIT_CODES.ERROR,
};

export function doctorExitCode(facts: DoctorFacts): number {
  return EXIT_BY_VERDICT[doctorVerdict(facts)];
}

export async function doctorCommand(deps: DoctorDeps): Promise<number> {
  const facts = await collectDoctorFacts(deps);
  deps.io.out(formatDoctor(facts));
  return doctorExitCode(facts);
}
