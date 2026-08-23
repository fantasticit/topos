/**
 * **「上传一个压缩包，装成技能」在宿主这一侧的落点。**
 *
 * ## 为什么必须有这一层
 *
 * 界面在 webview 里：它手上只有一个 `File`，说不出这份东西在盘上的路径——那也不该
 * 由它说（`uploads.ts` 开头那段讲的是同一件事）。而 `installSkills` 要的恰恰是一条
 * **盘上的路径**。中间这一步只能由宿主做：收下 base64 → 落到一个临时位置 →
 * 交给 `installSkills` → **不管成没成，把临时文件收掉**。
 *
 * ## 落点是 `<AGENT_HOME>/skills`，不是工作区
 *
 * 与 `run-driver.ts` 给模型装的那个 `skill_install` 工具**同一个落点**。装到工作区里
 * 的后果不是报错，是"换个工作区就得再装一遍"，以及同一台机器上出现两个"技能在哪"。
 *
 * ## 为什么不复用 `workspace.upload`
 *
 * 那条路把文件落进 `<工作区根>/uploads/` 并**永久留着**（它就是给"用户给模型的输入"
 * 准备的）。技能包不是输入，它是一次安装的中间态：装完就该消失。走那条路的结果是
 * 每装一个技能就在工作区里留一份几十 MB 的压缩包，而没有任何东西会去收它。
 *
 * ## 后缀在这里再判一次
 *
 * 界面已经用同一个 `isArchiveFile` 判过了，但那是 UX——它让用户在传之前就知道结果。
 * **控制面不能信客户端**：这一层是真正的闸门。两处判的是同一个函数（协议层那一份），
 * 所以不是两份判定。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { USER_SKILLS_DIRNAME } from '@topos/core';
import { ARCHIVE_SUFFIXES, isArchiveFile } from '@topos/core/protocol';
import { installSkills } from '@topos/plugin-skill';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { uploadNameOf } from './uploads.js';

/** 中转目录的前缀。带上它，用例（与人）才认得出漏下的是谁留的。 */
const STAGING_PREFIX = 'topos-skill-upload-';

/** 装上了哪几个。**一个包可能含多份技能**，所以是数组不是一个名字。 */
export interface SkillInstallResult {
  readonly installed: readonly string[];
}

/** 安装的两条路共用的那几个可选项。 */
interface InstallOptions {
  /** 同名已存在时是否覆盖。**由调用方显式给**，这一层不替用户决定。 */
  readonly force: boolean;
  /** 装成什么名字。源里有多份时 `installSkills` 会拒绝。 */
  readonly as?: string | undefined;
}

type HomeOf = Pick<ToposHost, 'process'>;

function skillsDirOf(host: HomeOf): string {
  return path.join(host.process.home, USER_SKILLS_DIRNAME);
}

/**
 * 把一份上传的压缩包装成技能。
 *
 * `name` 来自渲染层，与 `workspace.upload` 同一条规矩：**只留最后一段**
 * （`uploadNameOf` 剥两种分隔符、换掉危险字符）。剥完为空就是一次装不了的上传。
 */
export async function installSkillArchive(
  host: HomeOf,
  args: { readonly name: string; readonly bytes: string } & InstallOptions,
): Promise<SkillInstallResult> {
  const safe = uploadNameOf(args.name);
  if (safe === undefined) {
    throw new HostError(
      'INVALID_PARAMS',
      '该文件名无法在本机保存，安装未开始。请重命名后重新选择。',
      { rpcCode: -32602 },
    );
  }
  if (!isArchiveFile(safe)) {
    throw new HostError(
      'INVALID_PARAMS',
      `${safe} 不是受支持的压缩包格式：仅支持 ${ARCHIVE_SUFFIXES.join(' / ')}。` +
        '若它本身就是一个技能目录，请改用「选择目录」。',
      { rpcCode: -32602 },
    );
  }
  /*
   * **落到临时目录，`finally` 收掉。**
   *
   * 失败那条比成功那条更要紧：用户每传一个坏包就漏一份几十 MB 的东西，
   * 而这件事没有任何现象——直到某天盘满。
   */
  const staging = await mkdtemp(path.join(tmpdir(), STAGING_PREFIX));
  try {
    const file = path.join(staging, safe);
    await writeFile(file, Buffer.from(args.bytes, 'base64'));
    return await runInstall(host, file, args);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

/**
 * 从本机一条**已有路径**装：**目录或压缩包都走这里**。
 *
 * 存在的理由：用户自己在盘上攒了一份技能（或从别处 clone 下来的一整个仓库），
 * 让他先压成 zip 再传上来是白绕一圈——而桌面端本来就选得到（`pick_path` / `pick_file`）。
 *
 * ## 为什么压缩包也走这条，而不是上面那条 base64
 *
 * 上面那条是**没有原生对话框时的回退**：webview 里的 `File` 说不出自己在盘上的
 * 位置，只能把内容整个读出来编码传过去。有路径就别读内容——那一整圈上实测出过
 * 两处毛病（控制面的消息上限对单帧形同虚设、接收是 O(n²)，见 `ws.ts`），
 * 且代价随包的大小涨，而这条与包多大完全无关。
 *
 * 不必为压缩包另开一条 RPC：`installSkills` 的 `fetchSource` 本来就两种都认——
 * 是目录直接用，是文件先解到临时目录。方法名里的 `dir` 是历史，语义是"本机路径"。
 *
 * 路径由用户在系统选择器里挑，**不做额外的路径限制**：这与"往任意位置写"是反过来
 * 的方向（这里是读），而落点仍然只有 `<AGENT_HOME>/skills` 一个。
 */
export async function installSkillFromDir(
  host: HomeOf,
  args: { readonly source: string } & InstallOptions,
): Promise<SkillInstallResult> {
  return runInstall(host, args.source, args);
}

/**
 * 真正调下去那一步。**失败一律原样往上抛**：`installSkills` 的消息是专门写给用户看的
 * （「找不到 SKILL.md，两种拼法与两种位置都试过了」这种），再包一层通用话等于把它
 * 唯一有用的部分丢掉。
 */
async function runInstall(
  host: HomeOf,
  source: string,
  options: InstallOptions,
): Promise<SkillInstallResult> {
  const installed = await installSkills({
    source,
    force: options.force,
    skillsDir: skillsDirOf(host),
    ...(options.as === undefined ? {} : { as: options.as }),
  });
  return { installed };
}
