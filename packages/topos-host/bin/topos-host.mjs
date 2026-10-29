#!/usr/bin/env node
import { enableSidecarCompileCache } from '../dist/compile-cache.js';

// 先开编译缓存、再载入宿主：开之后才编译的模块才进缓存（`src/compile-cache.ts`）。
// 静态 import 会被提升到这一行之前执行，所以宿主必须动态载入。
enableSidecarCompileCache();
const { startFromArgv } = await import('../dist/main.js');

await startFromArgv(process.argv.slice(2));
