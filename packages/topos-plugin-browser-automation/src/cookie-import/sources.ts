/**
 * 能从哪些日常浏览器导入登录状态（U29）：本机检测到、且有资料目录的 Chromium 系浏览器。
 *
 * **只支持 macOS**。Windows 上这些浏览器的 Cookie 密钥由 DPAPI 保护，且 Chrome、Edge、Brave
 * 的新版本改用了「应用绑定加密」（`v20`），只有浏览器自己的提权服务解得开，外部进程做不到；
 * Linux 上密钥在各桌面环境各自的密钥环里，且本机无从验证。两处一律答「没有可导入的浏览器」，
 * 设置页随之不出现导入入口，「打开浏览器」手动登录的路径照旧可用。
 *
 * 宿主事实经入参注入，判定是纯函数。
 */
import path from 'node:path';

export interface ImportSource {
  /** 稳定标识；界面只回传它，后端据此重新查出路径，不认界面给的路径。 */
  readonly id: string;
  /** 给用户看的浏览器名（产品名，不是新文字）。 */
  readonly name: string;
  /** 资料根目录（含 `Local State` 与各资料子目录）。 */
  readonly userDataDir: string;
  /** 钥匙串里那一项的服务名与账户名。 */
  readonly keychainService: string;
  readonly keychainAccount: string;
}

interface Known {
  readonly id: string;
  readonly name: string;
  /** `~/Library/Application Support` 之下的相对位置。 */
  readonly macDir: readonly string[];
  readonly keychainService: string;
  readonly keychainAccount: string;
}

/** 顺序与本机浏览器的查找顺序一致。 */
const KNOWN: readonly Known[] = [
  {
    id: 'chrome',
    name: 'Google Chrome',
    macDir: ['Google', 'Chrome'],
    keychainService: 'Chrome Safe Storage',
    keychainAccount: 'Chrome',
  },
  {
    id: 'chromium',
    name: 'Chromium',
    macDir: ['Chromium'],
    keychainService: 'Chromium Safe Storage',
    keychainAccount: 'Chromium',
  },
  {
    id: 'edge',
    name: 'Microsoft Edge',
    macDir: ['Microsoft Edge'],
    keychainService: 'Microsoft Edge Safe Storage',
    keychainAccount: 'Microsoft Edge',
  },
  {
    id: 'brave',
    name: 'Brave',
    macDir: ['BraveSoftware', 'Brave-Browser'],
    keychainService: 'Brave Safe Storage',
    keychainAccount: 'Brave',
  },
];

export interface SourceFacts {
  readonly platform: string;
  readonly homedir: string;
  /** 该路径是否是一个存在的目录。 */
  readonly isDirectory: (dir: string) => boolean;
}

export function listImportSources(facts: SourceFacts): readonly ImportSource[] {
  if (facts.platform !== 'darwin') {
    return [];
  }
  return KNOWN.flatMap((known) => {
    const userDataDir = path.posix.join(
      facts.homedir,
      'Library',
      'Application Support',
      ...known.macDir,
    );
    return facts.isDirectory(userDataDir)
      ? [
          {
            id: known.id,
            name: known.name,
            userDataDir,
            keychainService: known.keychainService,
            keychainAccount: known.keychainAccount,
          },
        ]
      : [];
  });
}
