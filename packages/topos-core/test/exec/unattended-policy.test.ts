/**
 * **无人值守运行的可写集合**。
 *
 * design §3.1 记着一条完整的攻击链，第四环就在本文件守的这条边界上：
 *
 * > 无人值守作业读到提示注入 → `rm -rf ~/Documents` → `delete.bulk` → 无人可问
 * > → 预批准放行 → **`~/Documents` 在可写集合里** → 执行。
 *
 * 之所以第四环成立，是因为 `node/writable-roots.ts` 的 `defaultWritableRootsFor`
 * 在非 Windows 上返回 `[homedir]`，而 `host/run-driver.ts` 把它当 `extraWritableRoots`
 * 原样传进策略。**那是桌面交互档的决定，自动化运行不沿用它。**
 *
 * 用真实文件系统、真 realpath，理由与 `test/exec/policy.test.ts` 一字不差：本节要验的
 * 正是「文件系统语义」这一侧，mock 掉它等于把被测边界抹掉。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SANDBOX_MODE_SOURCES, resolveSandboxPolicy } from '@/exec/policy';
import { assertConfinedPolicy, isWithinRoot, writableRootsFor } from '@/exec/sandbox';
import { createNodePathResolver } from '@/node';
import type { PathResolver } from '@/scope/paths';
import { parseUnattendedPreapproval } from '@/security/approval';

const resolver: PathResolver = createNodePathResolver();

/** 一份最普通的预批准：只放行"读写落在工作区之外"这一类。 */
const PREAPPROVAL = parseUnattendedPreapproval({
  approvedMode: 'workspace-write',
  allowedViolations: ['path.outside'],
});

let base = '';
let home = '';
let workspace = '';
let temp = '';

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-unattended-')));
  home = path.join(base, 'home');
  workspace = path.join(base, 'home', 'projects', 'demo');
  temp = path.join(base, 'tmp');
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(path.join(home, 'Documents'), { recursive: true });
  fs.mkdirSync(temp, { recursive: true });
});

afterAll(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

function rootsOf(extraWritableRoots: readonly string[], unattended: boolean): readonly string[] {
  const resolved = resolveSandboxPolicy({
    workspaceRoot: workspace,
    resolver,
    deploymentMode: 'workspace-write',
    extraWritableRoots,
    ...(unattended ? { preapproval: PREAPPROVAL } : {}),
  });
  return writableRootsFor(assertConfinedPolicy(resolved.policy), { tempDirs: [temp] });
}

describe('自动化运行的可写集合只有工作区 + 临时区', () => {
  it('宿主那份「整个 $HOME」进不来——它是桌面交互档的决定，不是自动化运行的', () => {
    const roots = rootsOf([home], true);

    expect(roots).toEqual([workspace, temp]);
    expect(roots).not.toContain(home);
  });

  it('攻击链的第四环断在这里：`~/Documents` 落不进任何一个可写根', () => {
    const documents = path.join(home, 'Documents');

    const roots = rootsOf([home], true);

    expect(roots.some((root) => isWithinRoot(documents, root))).toBe(false);
  });

  it('收窄之后策略上根本没有 extraWritableRoots 这个字段，而不是留一个空数组', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      deploymentMode: 'workspace-write',
      extraWritableRoots: [home],
      preapproval: PREAPPROVAL,
    });

    expect('extraWritableRoots' in resolved.policy).toBe(false);
  });

  it('交互运行（没有预批准）照旧放行宿主给的额外根——收窄只对自动化运行生效', () => {
    const roots = rootsOf([home], false);

    expect(roots).toEqual([workspace, temp, home]);
  });

  it('禁区与会话归因不因收窄而丢失：收掉的只有额外可写根这一项', () => {
    const denied = path.join(workspace, '.topos');
    fs.mkdirSync(denied, { recursive: true });

    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      deploymentMode: 'workspace-write',
      extraWritableRoots: [home],
      deniedWritableRoots: [denied],
      sessionId: 's-automation',
      preapproval: PREAPPROVAL,
    });

    expect(resolved.policy.deniedWritableRoots).toEqual([denied]);
    expect(resolved.policy.sessionId).toBe('s-automation');
  });
});

/**
 * **收窄把"工作区之外"收掉，不该把"工作区之内"一起收掉。**
 *
 * 这一节守的是一条真会复发的路：`@topos/plugin-artifact` 的交付与草稿目录是工作区里的
 * 两个子目录，而**只读**的派生运行（团队成员 / 子代理）能交得出产出，靠的正是把它们
 * 作为 `extraWritableRoots` 显式列名——`read-only` 那一档的 `byMode` 是空表，除此之外
 * 它一个可写根都没有。
 *
 * 收窄此前逐字段重建策略、`extraWritableRoots` 一项不留，于是一次 `approvedMode:
 * 'read-only'` 的无人值守作业派出去的成员：可写根总数为 0，而它手里握着交付工具。
 * **那是一件调用了必然失败的工具**，回话说的是"不在本次运行的可写范围内"，
 * 而模型无论换什么写法都改不了它。
 *
 * 放行判据是**包含关系**，不是名字：收窄要守的那条攻击链（`~/Documents` → `rm -rf`）
 * 整条都在工作区之外，一个落在工作区里的根对它没有任何贡献。而 `workspace-write` 档下
 * 工作区本来就在可写集合里，这一条在那一档是恒等的。
 */
describe('收窄只收掉工作区之外的额外可写根', () => {
  it('只读的自动化运行里，工作区内的交付落点仍然可写——否则交付工具必然失败', () => {
    const landing = path.join(workspace, 'out');
    fs.mkdirSync(landing, { recursive: true });

    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      deploymentMode: 'read-only',
      extraWritableRoots: [landing],
      workspaceConstrainedWritableRoots: [landing],
      workspaceConstrainedRootIdentity: workspace,
      preapproval: parseUnattendedPreapproval({
        approvedMode: 'read-only',
        allowedViolations: [],
      }),
    });
    const roots = writableRootsFor(assertConfinedPolicy(resolved.policy), { tempDirs: [temp] });

    expect(resolved.policy.mode).toBe('read-only');
    expect(roots).toEqual([landing]);
    expect(resolved.policy.workspaceConstrainedWritableRoots).toEqual([landing]);
  });

  it('同一次调用里，工作区之外的那个照样被收掉——两者互不影响', () => {
    const landing = path.join(workspace, 'out');
    fs.mkdirSync(landing, { recursive: true });

    const roots = rootsOf([landing, home], true);

    expect(roots).toContain(landing);
    expect(roots).not.toContain(home);
  });

  it('工作区之外的根被收光时，字段整个消失，而不是留一个空数组', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      deploymentMode: 'workspace-write',
      extraWritableRoots: [home],
      preapproval: PREAPPROVAL,
    });

    expect('extraWritableRoots' in resolved.policy).toBe(false);
  });

  /**
   * 攻击链那一环要原样守住：本节放宽的只有"落在工作区里"这一种，而
   * `~/Documents` 与工作区**没有包含关系**——它是 `$HOME` 下的兄弟目录。
   */
  /**
   * **这次放行唯一真正危险的那种输入**：一个名字在工作区里、实际指向工作区之外的软链。
   *
   * 形态是具体的：上一轮 `workspace-write` 的运行（或用户自己）把 `<ws>/out` 换成指向
   * `~/Documents` 的软链，下一轮只读的无人值守作业若按字面判，整个目录就进了
   * 可写集合——攻击链第四环原样复活，而且这一次是从工作区**里面**开的门。
   *
   * ## 它杀得死什么、杀不死什么，如实记着
   *
   * **杀得死**：把收窄挪到 `resolveSandboxPolicy` 解析额外根**之前**。那时这一格还是
   * 字面量 `<ws>/linked-out`，判在工作区里、放行，本条当场红。
   *
   * **杀不死**：把 `containsPath` 换成对字符串做裸前缀比较（实测过，本文件全绿）。
   * 因为解析在上游已经做完了，进到收窄这一层的两端都已经是 realpath 之后的形态。
   * 「解析这一步本身做没做对」由 `test/exec/policy.test.ts` 的
   * 「先 realpath 再词法规范化」那一节守着，不在本节重复一遍。
   */
  it('名字在工作区里、实际指向工作区外的软链，照样被收掉', () => {
    const outside = path.join(home, 'Documents');
    const link = path.join(workspace, 'linked-out');
    fs.symlinkSync(outside, link, 'dir');

    const roots = rootsOf([link], true);

    expect(roots).not.toContain(link);
    expect(roots).not.toContain(outside);
    expect(roots.some((root) => isWithinRoot(outside, root))).toBe(false);
  });

  /**
   * **"在工作区里"必须是严格在里面，工作区根自己不算。**
   *
   * `containsPath(x, x)` 为真，于是一个**等于工作区根**的额外可写根会被当成"在里面"
   * 而留下来。撞上它需要 `workspaceRoot === $HOME`（唯一那么宽的产出方是
   * `defaultWritableRootsFor` 的 `[$HOME]`）。
   *
   * **默认布局下建不出这样一个工作区**：`createWorkspaceScope` 的
   * `assertKeepsLogsOutside` 拒绝圈住数据根的工作区根，而数据根默认在 `~/.topos`。
   * 把数据根挪出主目录（`TOPOS_HOME` / `--home` / 引导文件，都是产品自己提供的配置
   * 路径）之后就建得出来了。也就是说这条今天靠**一道为别的事写的闸**间接挡着——
   * 而这条用例守的是它自己该守的那一半，不指望那道闸。
   *
   * 本用例直接喂 `resolveSandboxPolicy`，因此它**证明不了**上面那条可达性；它证明的是
   * 「就算真喂进来一个等于工作区根的额外根，收窄也不许放行」。
   *
   * 那时的净效果是：一条**只读**的无人值守任务，`byMode` 是空表、按说一个地方都写不了，
   * 却因为这一条拿到了整个 `$HOME` 的写权限——design §3.1 那条攻击链
   * （提示注入 → `rm -rf ~/Documents`）第四环原样复活，而界面上这条任务写着"只读"。
   *
   * 一个等于工作区根的额外根表达的是"整个工作区可写"，那正是 `read-only` 这一档说它
   * 不给的东西。落点（`<ws>/out`）是严格在里面的，不受这一条影响。
   */
  it('额外根正好等于工作区根时收掉——只读那一档不许被它整个放开', () => {
    const asWorkspace = home;
    const resolved = resolveSandboxPolicy({
      workspaceRoot: asWorkspace,
      resolver,
      deploymentMode: 'read-only',
      extraWritableRoots: [asWorkspace, path.join(asWorkspace, 'out')],
      preapproval: parseUnattendedPreapproval({
        approvedMode: 'read-only',
        allowedViolations: [],
      }),
    });
    const roots = writableRootsFor(assertConfinedPolicy(resolved.policy), { tempDirs: [temp] });

    expect(roots).toEqual([path.join(asWorkspace, 'out')]);
    expect(roots).not.toContain(asWorkspace);
  });

  it('攻击链第四环仍然断着：工作区之外的目录一个都进不来', () => {
    const documents = path.join(home, 'Documents');
    const landing = path.join(workspace, 'out');
    fs.mkdirSync(landing, { recursive: true });

    const roots = rootsOf([landing, home, documents], true);

    expect(roots.some((root) => isWithinRoot(documents, root))).toBe(false);
  });
});

describe('预批准是第四种模式来源，不冒充「用户本次显式批准」', () => {
  it('闭集里多出 preapproval 一项，且既有三项一个不少', () => {
    expect([...SANDBOX_MODE_SOURCES]).toEqual(['approval', 'preapproval', 'session', 'deployment']);
  });

  it('预批准生效时 modeSource 是 preapproval——运维据它答得出「这次为什么是可写的」', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      deploymentMode: 'read-only',
      preapproval: PREAPPROVAL,
    });

    expect(resolved.policy.mode).toBe('workspace-write');
    expect(resolved.modeSource).toBe('preapproval');
    // 这一条就是「别让 modeSource: 'approval' 撒谎」的验收点。
    expect(resolved.modeSource).not.toBe('approval');
  });

  it('预批准压过会话记录与部署默认', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      sessionMode: 'read-only',
      deploymentMode: 'read-only',
      preapproval: PREAPPROVAL,
    });

    expect(resolved.policy.mode).toBe('workspace-write');
    expect(resolved.modeSource).toBe('preapproval');
  });

  it('用户本次显式批准仍然压过预批准——当场点头比常驻策略更具体', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      approvedMode: 'read-only',
      deploymentMode: 'workspace-write',
      preapproval: PREAPPROVAL,
    });

    expect(resolved.policy.mode).toBe('read-only');
    expect(resolved.modeSource).toBe('approval');
  });

  it('当场点头压过预批准，但可写集合仍然是收窄的那一份——那两件事互不相干', () => {
    const resolved = resolveSandboxPolicy({
      workspaceRoot: workspace,
      resolver,
      approvedMode: 'workspace-write',
      deploymentMode: 'read-only',
      extraWritableRoots: [home],
      preapproval: PREAPPROVAL,
    });

    expect(writableRootsFor(assertConfinedPolicy(resolved.policy), { tempDirs: [temp] })).toEqual([
      workspace,
      temp,
    ]);
  });
});
