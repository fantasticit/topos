/**
 * `topos init`：把配置向导跑一遍，然后落盘。
 *
 * ## 三条纪律
 *
 * **1. 没有终端就不问。** 管道、CI、`--json` 那些地方按不了回车；在那里挂一个
 * 输入框，进程会停在一个永远等不到回答的地方——比一句退出码 2 的报错糟得多。
 *
 * **2. 放弃就什么都不写。** 半份配置（写了数据根、没写端点）比没有配置更难查：
 * 下一条命令会以一句"缺少模型端点配置"失败，而用户记得自己刚跑过向导。
 *
 * **3. 引导文件先写，配置文档后写。** 顺序反过来的话，配置会落在**旧的**数据根
 * 底下，而下一条命令读的是新的——一次成功的向导，紧接着一句"还没配"。
 */
import os from 'node:os';

import { EXIT_CODES } from '../exit-codes.js';

import type { EnvTable } from './config.js';
import { openProcess, openWorkspace } from './runtime.js';
import { scaffoldWorkspace } from './scaffold.js';
import {
  SETUP_FIELDS,
  applySetup,
  defaultSetupValues,
  type SystemFacts,
  type WizardRunner,
} from './setup.js';
import { loadSettings, readCliConfig, writeBootstrap } from './settings.js';
import type { CliIo } from '../cli.js';

export interface InitDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  /** 是否连着终端。**缺省即没有**——不确定时按"没人可问"办。 */
  readonly isTty?: boolean;
  readonly homedir?: string;
  /** 收答案的那一方。不给即没有向导可跑（等同于没有终端）。 */
  readonly runWizard?: WizardRunner;
  /** 系统事实。**测试注入的就是它**，生产取 `os`。 */
  readonly systemFacts?: SystemFacts;
  readonly ascii?: boolean;
}

function systemFactsOf(deps: InitDeps): SystemFacts {
  if (deps.systemFacts !== undefined) {
    return deps.systemFacts;
  }
  // `os.userInfo()` 在没有 passwd 条目的容器里会抛，而那不该让向导打不开。
  let username = '';
  try {
    username = os.userInfo().username;
  } catch {
    username = '';
  }
  return { username, homedir: deps.homedir ?? os.homedir() };
}

/**
 * 跑一次向导并落盘。**转出给首启触发复用**——两处各写一遍，
 * 迟早出现"`init` 写了引导文件而首启没写"这种只在一条路径上成立的行为。
 */
export async function runSetup(deps: InitDeps): Promise<number> {
  // 判据是 `!== true`，不是 `=== false`：不确定时按"没人可问"办。
  // `--interactive` 能把管道上的运行强行算作交互，而管道对面按不了回车——
  // 向导要的是**真终端**，不是一句声明。
  if (deps.runWizard === undefined || deps.isTty !== true) {
    deps.io.err(
      '配置向导需要一个能打字的终端，而当前的标准输入不是。' +
        '用环境变量配置（TOPOS_MODEL_BASE_URL / TOPOS_MODEL_API_KEY / TOPOS_MODEL），' +
        '或者在终端里跑一次 topos init。',
    );
    return EXIT_CODES.USAGE;
  }

  const current = await loadSettings(deps.env, { homedir: deps.homedir });
  const runtimeForRead = openProcess({ home: current.home, env: deps.env });
  let doc;
  try {
    doc = (await readCliConfig(runtimeForRead)).doc;
  } finally {
    runtimeForRead.dispose();
  }

  const defaults = defaultSetupValues(systemFactsOf(deps), doc, {
    home: current.home,
    workspaceId: current.workspaceId,
  });
  const values = await deps.runWizard(SETUP_FIELDS, {
    defaults,
    ascii: deps.ascii ?? false,
  });
  if (values === undefined) {
    deps.io.err('向导没有走完，配置一个字节都没有改动。');
    return EXIT_CODES.USAGE;
  }

  // 顺序要紧：引导文件先落，配置文档才知道该写进哪棵树。
  // **用户名与数据根一起写进引导文件**：它是跨宿主的事实，桌面那边也要靠它
  // 才知道该打开哪个用户目录。只写数据根的话，桌面端会落回内置默认的 `local`，
  // 于是命令行看得见会话、桌面端是空的。
  writeBootstrap({ home: values.home, user: values.userId }, { homedir: deps.homedir });
  const runtime = openProcess({ home: values.home, env: deps.env });
  let scaffolded: readonly string[] = [];
  try {
    await applySetup(runtime, values);
    // **顺手把工作区建出来并铺上样例**：子代理要专家配置、流程要模板、团队要定义，
    // 一个都没有的话，模型第一次调 `subagent_start` 得到的是"没有这个专家"，
    // 而用户看到的是"这功能好像坏了"。
    const workspace = await openWorkspace(runtime, {
      userId: values.userId,
      workspaceId: values.workspaceId,
      createIfMissing: true,
    });
    try {
      scaffolded = await scaffoldWorkspace(workspace);
    } finally {
      workspace.dispose();
    }
  } finally {
    runtime.dispose();
  }
  deps.io.out(`配置已写入 ${values.home}。`);
  if (scaffolded.length > 0) {
    // 如实说铺了什么：只说一句"已就绪"，用户下一步照样不知道去哪儿找。
    deps.io.out(`已在工作区 ${values.workspaceId} 铺下样例：${scaffolded.join('、')}`);
  }
  deps.io.out('下一步：topos doctor 看端点通不通，然后直接跑 topos 开始对话。');
  return EXIT_CODES.OK;
}

export function initCommand(deps: InitDeps): Promise<number> {
  return runSetup(deps);
}
