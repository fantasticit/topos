/**
 * **子进程继承同一套限制**——放宽子进程创建之后唯一的安全底线。
 *
 * ## 为什么单独立一个文件
 *
 * 用户实测的失败链里，`child_process.spawn` / `fork` 一路 `EPERM`，esbuild 的
 * build service、jest-worker、vite 整条链断掉。裁决是**允许子进程 spawn**，
 * 而放宽的代价必须钉死：不能变成「父进程受限、子进程自由」。
 *
 * 调查结论（写在这里，因为它决定了本文件该测什么）：**本仓库没有任何一处禁止
 * 子进程创建**——三个后端都只收窄文件写效果，`process-runner.ts` 也不设进程组隔离。
 * 四个后端的限制之所以能覆盖整棵进程树，靠的都是同一件事：
 *
 *  - Seatbelt / bwrap / Landlock：内核对象（沙箱配置、挂载命名空间、Landlock 域）
 *    **随 `fork` / `exec` 继承**；
 *  - Windows 受限令牌：`CreateProcess` 缺省把调用者的令牌交给子进程。
 *
 * 这件事在包装层的**充分必要条件**只有一条：**载荷必须整条落在启动器的载荷位**，
 * 而不是「只把 argv[0] 包起来、参数原样跟在后面」。后者在每个后端上都能跑通、
 * 也不会有任何既有断言变红，但它会让 `sh -c "…"` 里派生的每一层都跑在限制之外。
 * 下面第一组用例就是钉这一条的跳闸线。
 *
 * 第二组是真内核的端到端证据：不是直接调后端，而是**经 `Bash` 工具**跑，因此连
 * 装配（壳、策略、完整性核对）一起被覆盖——单测全绿而产线没接上，这个仓库真出现过。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createBwrapBackend } from '@/exec/backends/bwrap';
import { createLandlockBackend } from '@/exec/backends/landlock';
import { createSeatbeltBackend } from '@/exec/backends/seatbelt';
import { createWindowsAclBackend } from '@/exec/backends/windows-acl';
import type { SandboxBackend, SandboxHost, SandboxPolicy } from '@/exec/sandbox';
import { createNodeProcessRunner, createNodeSandboxHost } from '@/node';
import { createBashTool } from '@/tools/bash';
import type { ToolContext } from '@/tools/types';

/**
 * 一条**多层**载荷：壳自己再派生一层去写文件。
 *
 * 这个形状是刻意的——它就是 `npm install`、`jest`、`esbuild` 的骨架：模型交给壳
 * 一条命令，真正落盘的是壳的孙辈。只包 argv[0] 的实现在这条载荷上会漏掉全部三层。
 */
const NESTED_PAYLOAD = ['/bin/sh', '-c', '/bin/sh -c "/usr/bin/touch /tmp/topos-escape"'];

function hostFor(platform: string): SandboxHost {
  return {
    platform,
    tempDirs: ['/private/tmp'],
    isExecutable: () => true,
  };
}

/** 四个后端各造一个，宿主事实全部注入，不依赖本机是什么平台。 */
const BACKENDS: readonly { readonly label: string; readonly backend: SandboxBackend }[] = [
  { label: 'seatbelt', backend: createSeatbeltBackend({ host: hostFor('darwin') }) },
  { label: 'bwrap', backend: createBwrapBackend({ host: hostFor('linux') }) },
  { label: 'landlock', backend: createLandlockBackend({ host: hostFor('linux') }) },
  {
    label: 'windows-acl',
    backend: createWindowsAclBackend({
      host: { ...hostFor('win32'), tempDirs: ['C:\\Temp'] },
      launcherArgv: ['C:\\node.exe', 'C:\\runner.js'],
    }),
  },
];

const POLICY: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: '/ws' };

describe('包装的是整棵进程树，不是第一层', () => {
  for (const { label, backend } of BACKENDS) {
    it(`${label}：载荷逐 token 原样落在启动器的载荷位，一个参数都不许被拆到限制之外`, () => {
      const argv = backend.confine(NESTED_PAYLOAD, POLICY).argv;

      // 末尾必须**逐 token 原样**就是那条载荷。`slice(-n)` 而不是 `includes`：
      // 参数被拆散、被重排、被塞进别的位置时，`includes` 照样是真。
      expect(argv.slice(-NESTED_PAYLOAD.length)).toEqual([...NESTED_PAYLOAD]);
    });

    it(`${label}：载荷里的 shell 字符串不被展开成多个 token——展开就等于绕开了限制`, () => {
      const argv = backend.confine(NESTED_PAYLOAD, POLICY).argv;

      // `-c` 后面那一整串是**一个** argv 元素。被拆开的话，壳拿到的就不是同一条
      // 命令，而拆它的那一层（我们）并不在任何限制之内。
      expect(argv.filter((token) => token === NESTED_PAYLOAD[2])).toHaveLength(1);
    });
  }
});

/**
 * 真内核的端到端证据。非 macOS 上自动跳过，因此**不是唯一保障**——上面那组
 * 确定性用例才是扛回归的那一层。
 */
const kernelHost = createNodeSandboxHost();
const seatbelt = createSeatbeltBackend({ host: kernelHost });
const runnable = seatbelt.supports();

let workspace = '';
let outside = '';

beforeAll(() => {
  if (!runnable) {
    return;
  }
  workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-ws-')));
  outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-out-')));
});

afterAll(() => {
  for (const dir of [workspace, outside]) {
    if (dir !== '') {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe.skipIf(!runnable)('经 Bash 工具跑时，孙进程同样受限（真内核）', () => {
  it('壳再派生一层去写工作区之外，照样被拦——不是只有直接子进程受限', async () => {
    // 声明空临时区的宿主：本用例的 `outside` 就在系统临时区里，拿真实宿主去测，
    // 测到的是「临时区被放行」，根本碰不到工作区边界那条线。
    const strict = createSeatbeltBackend({ host: { ...kernelHost, tempDirs: [] } });
    const tool = createBashTool({
      sandbox: { confine: (argv, policy) => strict.confine(argv, policy) },
      runner: createNodeProcessRunner(),
      requiredEnforcement: 'full',
    });
    const target = path.join(outside, 'grandchild.txt');
    const context = { policy: { mode: 'workspace-write', workspaceRoot: workspace } };

    const result = await tool.execute(
      { command: `/bin/sh -c "/usr/bin/touch '${target}'"` },
      context as unknown as ToolContext,
    );

    expect(fs.existsSync(target), '孙进程写到工作区之外去了——限制没有随进程树继承').toBe(false);
    expect(result.ok).toBe(false);
    expect(result.exitCode).not.toBe(0);
  }, 20_000);

  it('同一条孙进程写进工作区之内则放行——拦的是边界，不是"有孙进程"这件事本身', async () => {
    const tool = createBashTool({
      sandbox: { confine: (argv, policy) => seatbelt.confine(argv, policy) },
      runner: createNodeProcessRunner(),
      requiredEnforcement: 'full',
    });
    const target = path.join(workspace, 'grandchild.txt');
    const context = { policy: { mode: 'workspace-write', workspaceRoot: workspace } };

    const result = await tool.execute(
      { command: `/bin/sh -c "/usr/bin/touch '${target}'"` },
      context as unknown as ToolContext,
    );

    expect(result.ok, result.output).toBe(true);
    expect(fs.existsSync(target)).toBe(true);
  }, 20_000);
});

describe('真内核那两条的可用性本身也要被看见', () => {
  it('macOS 上必须真跑，不允许悄悄跳过', () => {
    expect(process.platform === 'darwin' ? runnable : true).toBe(true);
  });
});
