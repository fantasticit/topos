/**
 * 内核级插件的 Node 侧：**发现**、**内容摘要**、**授信账本的落盘**。
 *
 * 判定一律不在这里（与 `node/plugin-source.ts` 同规矩）：清单解析在
 * `plugin/manifest.ts`，授信判定在 `plugin/trust.ts`，加载顺序在 `plugin/loader.ts`。
 * 这一层只做三件与磁盘有关的事，因此换一种插件分发方式时上面那三份一行都不用改。
 *
 * ## 摘要范围裁决：**整棵包目录树，逐文件，含 `node_modules/`**
 *
 * 内核级插件与 core 同权限，`import` 会把它 `require` 的每一个文件都拉进本进程。
 * 因此摘要的范围只能按"这次点头到底覆盖了哪些会被执行的字节"来定：
 *
 *  - **只摘要入口**：改依赖不改入口 → 摘要不变 → 免确认。这条路太便宜了。
 *  - **只摘要 `package.json`**：更糟，连入口都不用改。
 *  - **排除 `node_modules/`**：那份排除清单本身就是新的免确认区，而依赖正是
 *    三方代码最集中的地方。
 *
 * 所以**什么都不排除**。代价如实写在这里：一次 `npm i` 会让摘要变、要重新确认。
 * 这是有意的——装依赖就是改代码，只是改的不是你自己写的那部分。
 *
 * **路径进摘要，不只是内容**：否则把 `evil.js` 改名成 `index.mjs` 摘要不变。
 *
 * **符号链接一律拒绝**（`plugin-digest-failed`）：它指向的内容进不了摘要，
 * 而 `import` 照样会跟过去。跟着链去算，摘要就覆盖到了包外的东西，"这次批的是
 * 这一份内容"当场不成立；不跟着算，就有一段会被执行的字节没进摘要。两条都不行，
 * 因此不给它第三种解释——算不出摘要就没有可授信的对象。
 */
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { parseKernelPluginManifest } from '../plugin/manifest.js';
import type { KernelPluginPackage } from '../plugin/loader.js';
import {
  assertTrustLedgerProtected,
  parseTrustLedger,
  pluginTrustLedgerPath,
  removeTrustRecord,
  serializeTrustLedger,
  upsertTrustRecord,
  type PluginTrustRecord,
  type PluginTrustStore,
} from '../plugin/trust.js';
import {
  PluginError,
  type KernelPluginManifest,
  type PluginErrorCode,
  type PluginId,
} from '../plugin/types.js';
import { isSafePathSegment } from '../scope/paths.js';
import { writeFileAtomic } from '../store/local/atomic-write.js';
import type { AgentHomeLayout } from '../scope/home.js';

/** 包描述的固定文件名。 */
export const PLUGIN_PACKAGE_FILE = 'package.json';

const DIGEST_ALGORITHM = 'sha256';

function sha256(text: string | Buffer): string {
  return createHash(DIGEST_ALGORITHM).update(text).digest('hex');
}

/** 一棵树里每个文件的「相对路径 + 内容摘要」，按相对路径排序。 */
async function fileDigests(root: string, current: string): Promise<string[]> {
  const entries = await readdir(current, { withFileTypes: true });
  const lines: string[] = [];
  for (const entry of entries) {
    const full = path.join(current, entry.name);
    if (entry.isSymbolicLink()) {
      throw new PluginError(
        'plugin-digest-failed',
        `插件目录 ${root} 里有符号链接 ${full}：它指向的内容进不了摘要，` +
          '而 import 照样会跟过去——那等于有一段会被执行的字节没被你批准过。',
      );
    }
    if (entry.isDirectory()) {
      // eslint-disable-next-line no-await-in-loop -- 逐层下去，深度通常个位数；
      // 并发遍历换来的那点速度，抵不上一份读到一半就抛的摘要更难排查。
      lines.push(...(await fileDigests(root, full)));
    } else if (entry.isFile()) {
      // eslint-disable-next-line no-await-in-loop -- 同上。
      const bytes = await readFile(full);
      // 相对路径用 POSIX 分隔符：同一棵树在两个平台上必须算出同一个摘要，
      // 否则一份在 macOS 上批过的插件，到 Windows 上会被判成"内容变了"。
      const relative = path.relative(root, full).split(path.sep).join('/');
      lines.push(`${relative}\0${sha256(bytes)}`);
    }
    // 其余（设备文件、FIFO）既不是目录也不是普通文件，不进摘要也不该出现在包里。
  }
  return lines;
}

/**
 * 一个插件包的内容摘要。形如 `sha256:<hex>`。
 *
 * 排序过：文件系统的遍历顺序在不同机器、不同文件系统上不一样，不排序的话
 * 同一棵树会算出不同的摘要，于是"内容没变"这件事根本判不出来。
 */
export async function kernelPluginDigest(root: string): Promise<string> {
  const lines = await fileDigests(root, root);
  return `${DIGEST_ALGORITHM}:${sha256([...lines].sort().join('\n'))}`;
}

/** 一个没能进入候选的包：**坏一个不该让其余从列表上消失**。 */
export interface RejectedKernelPlugin {
  /** 目录名。清单都解析不出来时，那是唯一叫得出的名字。 */
  readonly id: string;
  readonly root: string;
  readonly code: PluginErrorCode;
  readonly reason: string;
}

export interface KernelPluginDiscovery {
  readonly packages: readonly KernelPluginPackage[];
  readonly rejected: readonly RejectedKernelPlugin[];
}

export interface KernelPluginDiscoveryOptions {
  /**
   * **只看这一个 id**，缺省全看。
   *
   * 给的是"少算几棵树"，**不是**"少判几道"：被点到的那个包照样按此刻的全部内容
   * 算摘要、照样查账本。刻意做成一个 id 而不是一份谓词/白名单——后者会被拿来当
   * "只装我想装的那几个"，那是一条绕开发现的路（`alreadyLoaded` 上那段同理）。
   */
  readonly only?: PluginId | undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function codeOf(error: unknown): PluginErrorCode {
  return error instanceof PluginError ? error.code : 'manifest-invalid';
}

/**
 * 一个**读出了清单、还没算摘要**的候选。
 *
 * 分成两段不是为了好看：清单是一个几百字节的文件，摘要是整棵树（含 `node_modules/`）。
 * 两件事捆在一起，"我只想知道哪个目录叫这个名字"就得连带把每一棵树都 hash 一遍。
 * 拆开之后，按 id 点名时**只有被点到的那一个**走得到摘要那一步。
 */
interface KernelPluginCandidate {
  /** 目录名。清单读得出来时它未必等于插件 id，而摘要失败时它是唯一叫得出的名字。 */
  readonly dirName: string;
  readonly manifest: KernelPluginManifest;
  readonly root: string;
  readonly entryPath: string;
}

async function readCandidate(
  dir: string,
  name: string,
): Promise<KernelPluginCandidate | RejectedKernelPlugin> {
  const root = path.join(dir, name);
  try {
    const manifest = parseKernelPluginManifest(
      await readFile(path.join(root, PLUGIN_PACKAGE_FILE), 'utf8'),
    );
    return {
      dirName: name,
      manifest,
      root,
      // 入口相对包根解析。**越界已经在解析清单时拒过**（`parseEntry`），
      // 这里不再判第二次——两处判定必然漂移，而这一条漂松的后果是
      // 拿包外的文件冒充入口，套用这个包被批过的那份授信。
      entryPath: path.join(root, manifest.entry),
    };
  } catch (error) {
    return { id: name, root, code: codeOf(error), reason: messageOf(error) };
  }
}

async function digestCandidate(
  candidate: KernelPluginCandidate,
): Promise<KernelPluginPackage | RejectedKernelPlugin> {
  try {
    return {
      manifest: candidate.manifest,
      root: candidate.root,
      entryPath: candidate.entryPath,
      digest: await kernelPluginDigest(candidate.root),
    };
  } catch (error) {
    return {
      id: candidate.dirName,
      root: candidate.root,
      code: codeOf(error),
      reason: messageOf(error),
    };
  }
}

function isCandidate(
  one: KernelPluginCandidate | RejectedKernelPlugin,
): one is KernelPluginCandidate {
  return 'manifest' in one;
}

function isPackage(one: KernelPluginPackage | RejectedKernelPlugin): one is KernelPluginPackage {
  return 'manifest' in one;
}

/** 点名的那个 id 对不对得上。清单没读出来时，唯一叫得出的名字是目录名。 */
function named(one: KernelPluginCandidate | RejectedKernelPlugin, id: PluginId): boolean {
  return isCandidate(one) ? one.manifest.id === id : one.id === id;
}

/**
 * 扫一层插件目录：每个子目录一个包。
 *
 * **目录不在就是没装**，不是错误——这台机器上还没有插件是绝大多数机器的常态。
 * 真正的 fail-closed 在授信那一道：读不出清单就没有这个候选，而不是得到一份
 * 空声明（那等于一个没人看过声明的内核插件）。
 */
export async function discoverKernelPlugins(
  dir: string,
  options?: KernelPluginDiscoveryOptions,
): Promise<KernelPluginDiscovery> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return Object.freeze({ packages: Object.freeze([]), rejected: Object.freeze([]) });
  }
  // 排序过：列表进确认卡片与错误信息，顺序随文件系统变会让两次启动看起来不一样。
  const names = entries
    .filter((entry) => entry.isDirectory() && isSafePathSegment(entry.name))
    .map((entry) => entry.name)
    .sort();
  const candidates = await Promise.all(names.map(async (name) => readCandidate(dir, name)));
  /*
   * **点名在摘要之前**。这一行就是那个 N 倍放大的开关：清单已经读完（每个几百
   * 字节），此刻筛掉的每一个包，省下的是它整棵树的 sha256。判定一个字没变——
   * 留下的那个仍然要按**此刻的全部内容**算摘要。
   */
  const only = options?.only;
  const selected = only === undefined ? candidates : candidates.filter((one) => named(one, only));
  const read = await Promise.all(
    selected.map(async (one) => (isCandidate(one) ? digestCandidate(one) : one)),
  );
  return Object.freeze({
    packages: Object.freeze(read.filter(isPackage)),
    /*
     * **`not-kernel-plugin` 整个滤掉，连痕都不留。**
     *
     * `<home>/plugins/` 是一个用户手放东西的目录：里面完全可能躺着沙箱那一路退役
     * 之前装的旧插件、一个随手拷进去的 npm 包、或者一个解压残骸——它们在这里必然
     * 一个都读不出内核清单。留下来的话，那台机器每次启动都会为每一个报一次
     * "这次没有加载"，而那句话指向的是一件根本没发生的事，真正坏掉的那个于是淹在里面。
     */
    rejected: Object.freeze(
      read.filter(
        (one): one is RejectedKernelPlugin => !isPackage(one) && one.code !== 'not-kernel-plugin',
      ),
    ),
  });
}

// ── 授信账本 ──────────────────────────────────────────────────────────────

/**
 * **全仓唯一把三方代码拉进本进程的地方。**
 *
 * 写成一个具名导出而不是散在装配点里的一行，就是为了让它 grep 得到：
 * 「哪里会执行插件代码」这个问题必须有一个精确的答案，否则"授信在前"这条顺序
 * 约束没有可审查的对象。调用它之前必须已经过了 `loader.ts` 的授信闸——
 * 这个函数自己**不做任何判定**，它只负责执行。
 *
 * 走 `pathToFileURL` 而不是把路径直接交给动态导入：Windows 上 `C:\...` 会被当成
 * 协议名解析，而这条路在 POSIX 上看不出任何问题。
 */
export async function importKernelPluginModule(entryPath: string): Promise<unknown> {
  return import(pathToFileURL(entryPath).href);
}

export interface NodePluginTrustStoreOptions {
  readonly layout: AgentHomeLayout;
  /** 账本落点，缺省 `<AGENT_HOME>/users/plugin-trust.json`。**必须在保护区里**。 */
  readonly ledgerPath?: string | undefined;
}

/**
 * 授信账本的本地实现。
 *
 * **构造期就校验落点**（`assertTrustLedgerProtected`），而不是写的时候再看：
 * 一个落在模型可写目录里的账本等于没有授信——模型可以给自己写一条记录。
 * 这件事要在任何插件被加载之前就把运行时拦停，而不是等到第一次 `approve`。
 *
 * 写走 `writeFileAtomic`（全仓唯一那一份）：账本不像日志，坏一行还能续写，
 * 坏一半就是整份打不开，而打不开的账本按 `parseTrustLedger` 的规矩会让
 * **所有**插件停摆——这是刻意的 fail-closed，但没必要让掉电来触发它。
 */
export function createNodePluginTrustStore(options: NodePluginTrustStoreOptions): PluginTrustStore {
  const ledgerPath = options.ledgerPath ?? pluginTrustLedgerPath(options.layout);
  assertTrustLedgerProtected(options.layout, ledgerPath);

  const read = async (): Promise<readonly PluginTrustRecord[]> => {
    let text: string;
    try {
      text = await readFile(ledgerPath, 'utf8');
    } catch {
      // **文件不存在是正常状态**（首次运行）。注意这不是在吞损坏：文本读到了
      // 就一定交给 `parseTrustLedger` 去炸。
      return Object.freeze([]);
    }
    return parseTrustLedger(text);
  };

  return Object.freeze({
    read,
    async approve(record: PluginTrustRecord): Promise<void> {
      await writeFileAtomic(
        ledgerPath,
        serializeTrustLedger(upsertTrustRecord(await read(), record)),
      );
    },
    async revoke(id: PluginId): Promise<void> {
      const records = await read();
      const next = removeTrustRecord(records, id);
      /*
       * **没有那条记录就一个字节都不写。**
       *
       * 撤销是幂等的，而一次"写一份逐字相同的账本"不是无害的空转：它是一次真的
       * 落盘（原子写会换掉 inode），账本的修改时刻因此在什么都没发生时也会动——
       * 而这份文件恰恰是排查"谁在什么时候批过什么"时要看的那一份。
       */
      if (next.length === records.length) {
        return;
      }
      await writeFileAtomic(ledgerPath, serializeTrustLedger(next));
    },
  });
}
