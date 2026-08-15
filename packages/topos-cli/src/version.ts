/**
 * 包版本。
 *
 * 写成常量而不是 `import pkg from '../package.json'`：后者会把 package.json
 * 拷进 dist（`resolveJsonModule` + `rootDir` 的老问题），也会让浏览器侧的打包器
 * 把整个清单打进产物。常量与清单是否一致由 `test/package/manifest.test.ts` 机检——
 * 那条测试存在的唯一理由就是让这里的手写值不会悄悄过期。
 */
export const CLI_VERSION = '0.0.1';

/** 现场导出与 `doctor` 都要报它（design D5）。 */
export interface RuntimeFacts {
  readonly cliVersion: string;
  readonly nodeVersion: string;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
}

export function runtimeFacts(): RuntimeFacts {
  return {
    cliVersion: CLI_VERSION,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
  };
}
