#!/usr/bin/env node
import { enableSidecarCompileCache } from '../dist/compile-cache.js';

// 先开编译缓存、再载入宿主：开之后才编译的模块才进缓存（`src/compile-cache.ts`）。
// 静态 import 会被提升到这一行之前执行，所以宿主必须动态载入。
const compileCache = enableSidecarCompileCache();
// 这两行只写 stderr：此时日志还没接上，而卡在模块载入时它们是唯一的线索（壳把它落进 host-console.log）。
process.stderr.write(
  `[topos-host] 入口已运行 uptime=${String(Math.round(process.uptime() * 1000))}ms compileCache=${compileCache}\n`,
);
const { startFromArgv } = await import('../dist/main.js');
process.stderr.write(
  `[topos-host] 模块已载入 uptime=${String(Math.round(process.uptime() * 1000))}ms\n`,
);

await startFromArgv(process.argv.slice(2));
