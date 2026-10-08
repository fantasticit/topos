/**
 * 三层之间的边界（design D7、Risks 第二条）。
 *
 * design 的原话是「渲染逻辑与协议消费解耦，换库不影响 `src/transport/`」。
 * 这句承诺兑不兑得了，取决于**有没有东西在守**——真到换库那天才发现渲染代码里
 * 散落着对帧结构的直接依赖，为时已晚。
 *
 * ESLint 的 `no-restricted-imports` 是第一道；这里是第二道，**扫真实源码树**，
 * 覆盖 ESLint 够不着的动态 `import()` 与字符串拼出来的模块名。两道都要有：
 * lint 配置本身也可能被改掉，而改掉它不会让任何测试变红——除非有这一条。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const srcRoot = path.join(packageRoot, 'src');

function filesUnder(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return filesUnder(full);
    }
    return /\.tsx?$/.test(entry) ? [full] : [];
  });
}

function sourcesIn(relative: string): readonly { path: string; text: string }[] {
  return filesUnder(path.join(srcRoot, relative)).map((file) => ({
    path: path.relative(packageRoot, file),
    text: readFileSync(file, 'utf8'),
  }));
}

/** 任何形式的模块引用：静态 import / export from / 动态 import() / require()。 */
function mentions(text: string, moduleName: string): boolean {
  const quoted = `['"\`]${moduleName.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&')}(/[^'"\`]*)?['"\`]`;
  return new RegExp(quoted).test(text);
}

describe('渲染层不认识协议', () => {
  it('src/render/ 下没有任何文件引用 @topos/core', () => {
    const offenders = sourcesIn('render')
      .filter((file) => mentions(file.text, '@topos/core'))
      .map((file) => file.path);

    expect(offenders).toEqual([]);
  });

  it('src/render/ 下没有任何文件直接碰 node:fs', () => {
    const offenders = sourcesIn('render')
      .filter((file) => mentions(file.text, 'node:fs') || mentions(file.text, 'fs'))
      .map((file) => file.path);

    expect(offenders).toEqual([]);
  });
});

describe('协议消费路径不认识渲染库', () => {
  it('src/transport/ 与 src/view/ 下没有任何文件引用 ink 或 react', () => {
    const offenders = [...sourcesIn('transport'), ...sourcesIn('view')]
      .filter((file) => mentions(file.text, 'ink') || mentions(file.text, 'react'))
      .map((file) => file.path);

    // 非交互模式、stdio 服务端、纯测试进程里根本没有终端；
    // 传输层一旦拉进渲染库，这三条路径就全都跑不起来。
    expect(offenders).toEqual([]);
  });

  it('src/transport/ 下没有任何文件直接碰 node:fs', () => {
    const offenders = sourcesIn('transport')
      .filter((file) => mentions(file.text, 'node:fs'))
      .map((file) => file.path);

    expect(offenders).toEqual([]);
  });
});

describe('领域无关', () => {
  /**
   * Topos 已独立成仓，**但仍不得含任何宿主业务概念**。`nslide` 留在禁词表里
   * 不是历史包袱：它是这批代码的来源，恰恰最可能被无意中带进来。
   * 这条最容易在无意中破功：随手写个示例、起个变量名，业务词汇就进来了。
   */
  const FORBIDDEN = ['nslide', 'pptx', 'powerpoint', '幻灯片', '演示文稿'];

  it('src/ 下不出现任何宿主业务词汇（含注释与字符串）', () => {
    const offenders = filesUnder(srcRoot)
      .map((file) => ({ path: path.relative(packageRoot, file), text: readFileSync(file, 'utf8') }))
      .flatMap((file) => {
        const hits = FORBIDDEN.filter((word) =>
          file.text.toLowerCase().includes(word.toLowerCase()),
        );
        return hits.length === 0 ? [] : [`${file.path}: ${hits.join(', ')}`];
      });

    expect(offenders).toEqual([]);
  });
});

describe('唯一的编解码入口', () => {
  it('只有 codec-pipe.ts 引入编解码函数——两种传输因此走的是同一段代码', () => {
    // 只认 import 语句：注释里提到函数名是好事（那是在解释为什么），
    // 真正要卡的是"又一个地方把它引进来自己用"。
    const importsCodec = /import\s*\{[^}]*\b(encodeFrame|decode(Server|Client)Frame)\b[^}]*\}/;
    const callers = sourcesIn('transport')
      .filter((file) => importsCodec.test(file.text))
      .map((file) => path.basename(file.path));

    // 多一个调用点，就多一条可能绕过版本校验或逃生舱归一化的路径。
    expect(callers).toEqual(['codec-pipe.ts']);
  });
});

describe('插件顶层命令所有权', () => {
  it('CLI 进程入口具体化通用 Node process platform', () => {
    const source = readFileSync(path.join(srcRoot, 'cli.ts'), 'utf8');

    expect(source).toContain('createCliProcessPlatform');
  });

  it('普通运行与持续会话的进程附件都绑定本轮 generation registry', () => {
    const attachmentBinding =
      /forPlugin:\s*\(plugin:\s*PluginIdentity\)\s*=>\s*processPlatform\.runs\(\s*plugin,\s*pluginGeneration\.snapshot\.registry\s*\)/u;
    const sources = ['connect.ts', 'repl-session.ts'].map((file) =>
      readFileSync(path.join(srcRoot, 'commands', file), 'utf8'),
    );

    expect(sources.every((source) => attachmentBinding.test(source))).toBe(true);
  });

  it('External Agent 命令不在 CLI 静态 parser、分派器或帮助中保留 fallback', () => {
    const commands = path.join(srcRoot, 'commands');
    const staticOwners = [
      'external-agent.ts',
      'external-args.ts',
      'external-run.ts',
      'external-runtime.ts',
      'external-session.ts',
    ].filter((file) => existsSync(path.join(commands, file)));
    const platformSources = ['args.ts', 'dispatch.ts', 'run.ts'].filter((file) => {
      const source = readFileSync(path.join(commands, file), 'utf8');
      return /external-agent|--agent|--project|authorizeExternalTask/u.test(source);
    });
    const directImports = filesUnder(srcRoot)
      .filter((file) => path.basename(file) !== 'replay.ts')
      .filter((file) => mentions(readFileSync(file, 'utf8'), '@topos/plugin-external-agent'))
      .map((file) => path.relative(packageRoot, file));

    expect({ staticOwners, platformSources, directImports }).toEqual({
      staticOwners: [],
      platformSources: [],
      directImports: [],
    });
  });

  it('Workflow 命令语法与行为不在 CLI 命令树保留静态 owner 或 fallback', () => {
    const commands = path.join(srcRoot, 'commands');
    const legacyOwners = ['workflow.ts', 'workflow-command.ts', 'workflow-args.ts'].filter((file) =>
      existsSync(path.join(commands, file)),
    );
    const forbidden = [
      /\bworkflowCommand\b/u,
      /\bparseWorkflowTemplate\b/u,
      /\bformatWorkflowDiagnostics\b/u,
      /\btoWorkflowDiagnostic\b/u,
      /\bWORKFLOW_FILE_NAME\b/u,
      /\bpaths\.workflows\b/u,
      /\blook-first\.md\b/u,
      /kind\s*:\s*['"]workflow['"]/u,
      /['"]expert['"]\s*\|\s*['"]workflow['"]/u,
      /command\.kind\s*===\s*['"]workflow['"]/u,
    ];
    const offenders = sourcesIn('commands')
      .filter((file) => path.basename(file.path) !== 'runtime-plugin-wiring.ts')
      .flatMap((file) => {
        const code = file.text.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/.*$/gmu, '');
        return forbidden.filter((pattern) => pattern.test(code)).map(() => file.path);
      });

    expect({ legacyOwners, offenders }).toEqual({ legacyOwners: [], offenders: [] });
  });

  it('CLI 组合根不创建 raw supervisor，也不直接调用 External standalone runtime', () => {
    const offenders = filesUnder(srcRoot)
      .map((file) => ({ path: path.relative(packageRoot, file), text: readFileSync(file, 'utf8') }))
      .filter((file) =>
        /createNodeProcessSupervisor|createStandaloneExternalRuntime|\bProcessSupervisor\b/u.test(
          file.text,
        ),
      )
      .map((file) => file.path);

    expect(offenders).toEqual([]);
  });
});

describe('legacy authority 尚未接入发行信任锚', () => {
  it('CLI 组合根不创建占位 ownership registry', () => {
    const source = readFileSync(path.join(srcRoot, 'cli.ts'), 'utf8');

    expect(source).not.toMatch(/createLegacyOwnershipRegistry|legacyOwnershipTrustKey/u);
  });
});
