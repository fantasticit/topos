#!/usr/bin/env node
/**
 * `topos` 可执行入口。
 *
 * 它只做三件事：把 argv 交给命令层、把输出写到对应的流、按返回码退出。
 * 逻辑一律不在这里——这个文件在测试里跑不到（它是进程边界），
 * 放任何判断进来都是放进一个没有测试覆盖的地方。
 */
import { runCli } from '../dist/cli.js';

const code = await runCli(
  process.argv.slice(2),
  {
    out: (text) => process.stdout.write(`${text}\n`),
    err: (text) => process.stderr.write(`${text}\n`),
  },
  { isTty: process.stdin.isTTY === true && process.stdout.isTTY === true },
);

process.exitCode = code;
