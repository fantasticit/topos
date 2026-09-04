/**
 * 控制面的 `doctor.check`（`topos-observability` tasks §8.2）：**跑一遍探测，回结构化 facts**。
 *
 * ## 探测不在这里
 *
 * 三项探测住在 `@topos/doctor/node`，**全仓只此一份**。宿主再写一遍正是那个包的注释
 * 警告过的来路：「同一份探测，两个消费者——自检说 partial 而归档说 full 是最能误导人
 * 的那种不一致」。这一层只做探测函数刻意不做的那件事：**把这个宿主的设置解析成
 * 它要的入参**（design D5）。
 *
 * ## 设置从哪儿来
 *
 * 桌面这边来自 `config.json` 里的模型档案（`readModelDoc` / `currentModelProfile`），
 * **不是命令行那套 `loadSettings`**——那一套读的是环境变量加 `cli/config.json`，
 * 拿它来解释桌面的配置只会给出一份看着正常、内容却答非所问的报告。
 */
import { listWorkspaceIds } from '@topos/core';
import type { ModelProfileDoc } from '@topos/core';
import type { DoctorFacts, SettingSource, SettingSources } from '@topos/doctor';
import { probeDoctor } from '@topos/doctor/node';
import { workspaceSkillSource } from '@topos/plugin-skill';
import type { EndpointProbe } from '@topos/doctor/node';

import type { ToposHost } from './host.js';
import { readModelDoc } from './model-doc.js';
import { sandboxRemedyOf } from './sandbox-remedy.js';
import { DEFAULT_USER_ID, HOST_REQUIRED_ENFORCEMENT } from './types.js';

/**
 * 一个工作区都没有时拿它去探技能。**与命令行内置的默认同名**（`DEFAULT_WORKSPACE_ID`）：
 * 两个宿主对"还没选工作区时说的是哪一个"给出不同答案，是没必要的第二份真相。
 *
 * 探不到即一条要报的事实（`probeSkills` 不创建工作区，这是刻意的：自检不该有副作用）。
 */
const FALLBACK_WORKSPACE_ID = 'default';

/**
 * 自检的事实，**外加按平台分叉的那段沙箱说明**。
 *
 * 为什么它非跟着 RPC 一起走不可：归因（`@topos/doctor` 的 `failureRemedyOf`）对
 * 「本机没有可用沙箱后端」这一类只立了 `needsPlatformSandboxRemedy` 这个标志，
 * 真正说得出"这台机器上该装什么"的那段话按平台分叉，住在本包的 `sandboxRemedyOf`。
 * 而**桌面界面跑在 webview 里，拿不到平台**——它没有 `process.platform`，也不该有。
 *
 * 消费者不接上去的下场是：用户读到"沙箱没起来"，却不知道下一步该做什么
 * （`topos-observability` §10.2 记着的那笔欠账，这一行就是还它）。
 */
export interface DoctorCheckResult extends DoctorFacts {
  readonly sandboxRemedy: string;
}

export interface DoctorCheckOptions {
  /** 端点探针。缺省真发一次请求；用例注入替身，免得自检去连一个真地址。 */
  readonly probeEndpoint?: EndpointProbe | undefined;
  readonly timeoutMs?: number | undefined;
}

/**
 * 各项设置**最终由谁定的**。只进展示与自检，不参与任何判定。
 *
 * 模型三项逐字段判断：缺密钥时，已经落盘的端点和模型仍应显示来自配置文件，不能
 * 因整组尚不可用而一起退回默认。用户标识多一档 `env`（`TOPOS_USER` 真的会被读，
 * 见 `main.ts`），但命令行参数 `--user` 与引导文件那两条路在这一层看不见——它们会
 * 一起报成 `file`。如实写在这里，而不是让那三个来源共用一个看不出区别的标签。
 */
function sourcesOf(
  host: ToposHost,
  current: ReturnType<typeof currentSettingsOf>,
  workspacePicked: boolean,
): SettingSources {
  const userFromEnv = typeof host.env.TOPOS_USER === 'string' && host.env.TOPOS_USER.trim() !== '';
  return {
    userId: userFromEnv ? 'env' : userSourceOf(host.userId),
    workspaceId: workspacePicked ? 'file' : 'default',
    baseUrl: nonBlank(current?.baseUrl) ? 'file' : 'default',
    apiKey: current?.auth === 'none' || nonBlank(current?.apiKey) ? 'file' : 'default',
    model: nonBlank(current?.remoteModelId) ? 'file' : 'default',
  };
}

function userSourceOf(userId: string): SettingSource {
  return userId === DEFAULT_USER_ID ? 'default' : 'file';
}

/**
 * 缺的是哪几项。
 *
 * 报的是**模型档案的字段名**，不是命令行那套环境变量名：桌面用户改的是那张表单，
 * 告诉他去设 `TOPOS_BASE_URL` 是在指一条他走不到的路。`probeEndpoint` 明说这批
 * 名字「由调用方决定怎么叫」，正是为了这件事。
 */
function nonBlank(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

function currentSettingsOf(doc: ModelProfileDoc) {
  const profile = doc.profiles.find((one) => one.id === doc.currentId);
  const channel = doc.channels.find((one) => one.id === profile?.channelId);
  if (profile === undefined && channel === undefined) {
    return undefined;
  }
  return {
    baseUrl: channel?.baseUrl,
    remoteModelId: profile?.remoteModelId,
    auth: channel?.auth,
    apiKey: channel === undefined ? undefined : doc.channelSecrets[channel.id],
  };
}

function missingOf(current: ReturnType<typeof currentSettingsOf>) {
  if (current === undefined) {
    return ['baseUrl', 'model'];
  }
  return [
    ...(nonBlank(current.baseUrl) ? [] : ['baseUrl']),
    ...(current.auth === 'bearer' && !nonBlank(current.apiKey) ? ['apiKey'] : []),
    ...(nonBlank(current.remoteModelId) ? [] : ['model']),
  ];
}

/**
 * 探测用哪个工作区：**选中的那个**，没选就取盘上第一个，一个都没有才回落到默认名。
 *
 * 少了这一层，自检报的是另一个工作区的技能——一份看着正常、内容却答非所问的报告。
 */
async function workspaceTargetOf(host: ToposHost): Promise<{ id: string; picked: boolean }> {
  if (host.selectedWorkspaceId !== null) {
    return { id: host.selectedWorkspaceId, picked: true };
  }
  const ids = await listWorkspaceIds(host.process, host.userId);
  const first = ids[0];
  return first === undefined
    ? { id: FALLBACK_WORKSPACE_ID, picked: false }
    : { id: first, picked: true };
}

export async function doctorCheck(
  host: ToposHost,
  options: DoctorCheckOptions = {},
): Promise<DoctorCheckResult> {
  const current = currentSettingsOf(await readModelDoc(host.process.docs));
  const missing = missingOf(current);
  const workspace = await workspaceTargetOf(host);
  /*
   * **用宿主自己那份运行时**（`host.process`），不另开一个。
   *
   * 另开的话，沙箱那一项探的是另一棵目录树里的接缝、技能那一项去的是另一个 home
   * ——两句都对，合起来解释不通。释放也不在这里：这份运行时是宿主的组合根装的，
   * 由它 `dispose`。
   */
  const facts = await probeDoctor({
    runtime: host.process,
    userId: host.userId,
    workspaceId: workspace.id,
    /*
     * **技能怎么列由本包给**，`@topos/doctor` 不认识任何插件。
     *
     * 给的必须是**三层叠加的那一份**（`<ws>/skills` > `<home>/skills` > 包自带）
     * ——也就是模型手里那一份。自己扫一遍工作区目录的话，自检报的数会比模型少
     * 一大批，而那不报错。
     */
    skillsOf: workspaceSkillSource,
    requiredEnforcement: HOST_REQUIRED_ENFORCEMENT,
    endpoint: {
      baseUrl: missing.length === 0 ? current?.baseUrl : undefined,
      missing,
      sources: sourcesOf(host, current, workspace.picked),
    },
    probeEndpoint: options.probeEndpoint,
    timeoutMs: options.timeoutMs,
  });
  /*
   * **无条件带上**，不看沙箱这次可不可用：客户端拿它来接归因，而归因说的是
   * *某一次运行*为什么停——那次可能发生在几天前，与此刻这台机器的探测结果无关。
   * 按"当下不可用才给"来省这个字段，会让历史失败的下一步凭空消失。
   */
  return { ...facts, sandboxRemedy: sandboxRemedyOf() };
}
