/**
 * 每个用例文件一个空的用户主目录。
 *
 * 技能列表会读用户主目录下的只读外部技能（`~/.claude/skills`，见 `src/skill-layers.ts`），
 * 而用例经平台夹具起的进程上下文缺省取 `os.homedir()`。不隔离的话，开发者本机装过什么
 * 技能就会进清单，同一条用例在两台机器上结论不同。`os.homedir()` 先读 `HOME`
 * （Windows 读 `USERPROFILE`），这里把两者都指到一个临时空目录。
 */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll } from 'vitest';

const home = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'topos-skill-home-')));
const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
process.env.HOME = home;
process.env.USERPROFILE = home;

afterAll(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  rmSync(home, { recursive: true, force: true });
});
