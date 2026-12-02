/**
 * 本机编程助手插件的领域字节扫描器（App 门禁与平台五包门禁共用）。按**领域字节**扫，不按包名：
 * 包名、能力键与 control 前缀、命名空间、环境变量、显示名、旧帧类型、旧 DTO 字段与 `External*`
 * 组件 / 类型名，路径与正文都算。
 */
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const IGNORED_DIRECTORIES = new Set(['coverage', 'dist', 'node_modules', 'target']);

export const EXTERNAL_DOMAIN_PATTERN = new RegExp(
  [
    'plugin-local-engines(?![a-z0-9-])',
    'local-engines',
    String.raw`topos\.local-engines`,
    'TOPOS_LOCAL_ENGINES',
    '本机编程助手',
    String.raw`\b[Ee]xternalAgent\w*`,
    String.raw`\bExternal(?:Task|Scope|Runtime|Session|Host|Grant|Turn|Composer|Binding|Profile|Recipient|Execution)\w*`,
    String.raw`\bexternal(?:Project|Binding|Turn|Grant|Execution|InputSnapshot|Entry)\w*`,
    'hasExternalTasks',
    'LOCAL_AGENT_LABELS',
    'legacyCliCompat',
    'features/external',
    '外部 Agent',
  ].join('|'),
  'u',
);

export interface DomainHit {
  readonly file: string;
  readonly line: number;
  readonly token: string;
}

export function filesUnder(root: string): readonly string[] {
  let stat;
  try {
    stat = lstatSync(root);
  } catch {
    return [];
  }
  if (stat.isFile()) {
    return [root];
  }
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      return IGNORED_DIRECTORIES.has(entry.name) ? [] : filesUnder(target);
    }
    return entry.isFile() ? [target] : [];
  });
}

/**
 * git 认为该忽略的那些路径（铺包产物、sidecar 与插件目录暂存）：它们是构建输出，里面本来就有
 * 插件的包名，不是平台源码。台账扫描口径同样排除 `.gitignore` 项。
 */
export function gitIgnoredIn(base: string, files: readonly string[]): ReadonlySet<string> {
  if (files.length === 0) {
    return new Set();
  }
  let output = '';
  try {
    output = execFileSync('git', ['check-ignore', '--stdin', '-z'], {
      cwd: base,
      input: files.join('\0'),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    // 退出码 1 表示一个都不忽略；其余失败照实抛出，免得扫描悄悄塌成空。
    if ((error as { status?: number }).status !== 1) {
      throw error;
    }
  }
  return new Set(output.split('\0').filter((file) => file !== ''));
}

export function externalHitsIn(
  base: string,
  roots: readonly string[],
  options: { readonly respectGitIgnore?: boolean } = {},
): readonly DomainHit[] {
  return roots.flatMap((root) => {
    const files = filesUnder(path.join(base, root));
    const ignored =
      options.respectGitIgnore === true
        ? gitIgnoredIn(
            base,
            files.map((file) => path.relative(base, file).replaceAll('\\', '/')),
          )
        : new Set<string>();
    return files.flatMap((absolute) => {
      const file = path.relative(base, absolute).replaceAll('\\', '/');
      if (ignored.has(file)) {
        return [];
      }
      const pathHit = EXTERNAL_DOMAIN_PATTERN.exec(file);
      const hits: DomainHit[] = pathHit === null ? [] : [{ file, line: 0, token: pathHit[0] }];
      const bytes = readFileSync(absolute);
      if (bytes.includes(0)) {
        return hits;
      }
      bytes
        .toString('utf8')
        .split('\n')
        .forEach((text, index) => {
          const match = EXTERNAL_DOMAIN_PATTERN.exec(text);
          if (match !== null) {
            hits.push({ file, line: index + 1, token: match[0] });
          }
        });
      return hits;
    });
  });
}
