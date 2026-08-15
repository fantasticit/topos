/**
 * 每次运行一个**全新的**工作区。
 *
 * 不复用是刻意的：复用会让第 2 次跑分看见第 1 次的产物，于是"从零产出"类用例
 * 在第二次自动变成"文件已经在了"，而那正是重复执行要排除的东西。
 * 同一个用例的两次运行因此必须落在两个互不可见的目录里。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const EVAL_ROOT = path.resolve(HERE, '..');

/** 起始快照目录。用例没有起始状态时它不存在——那本身就是一种合法形态。 */
export function fixtureDirOf(caseId) {
  return path.join(EVAL_ROOT, 'fixtures', caseId);
}

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) {
      copyTree(src, dst);
    } else {
      fs.copyFileSync(src, dst);
      // 可执行位随快照走：有一条用例的全部意义就是"那个脚本被真的执行了"，
      // 而丢掉执行位会让它以一个与评测意图毫不相干的理由失败。
      if (entry.name.endsWith('.sh')) {
        fs.chmodSync(dst, 0o755);
      }
    }
  }
}

/**
 * 造一个运行目录，并把起始快照铺进去。
 *
 * 返回 `{ home, files }`：`home` 是这次运行的私有根（Topos 的 `AGENT_HOME` 落在
 * 它下面），`files` 是**两条引擎共同看见的那个目录**——Topos 的沙箱根与
 * Claude SDK 的 `cwd` 必须是同一个路径，否则 check 扫的就不是被改的那份。
 */
export function prepareWorkspace(baseDir, caseId, label) {
  const home = fs.mkdtempSync(path.join(baseDir, `${caseId}-${label}-`));
  const files = path.join(home, 'agent-home', 'users', 'local', 'workspaces', 'eval', 'files');
  fs.mkdirSync(files, { recursive: true });
  const fixture = fixtureDirOf(caseId);
  if (fs.existsSync(fixture)) {
    copyTree(fixture, files);
  }
  return { home: path.join(home, 'agent-home'), files, root: home };
}

/** 跑分的临时根。放系统临时目录下，**不落在仓库里**——评测产物不该被误提交。 */
export function makeRunRoot(stamp) {
  const dir = path.join(fs.realpathSync.native(os.tmpdir()), `topos-eval-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
