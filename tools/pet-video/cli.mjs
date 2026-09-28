/**
 * `pnpm pet:video <build|check> …`：桌宠视频素材管线入口。
 *   build <素材目录> --id <宠物 id> [--name <名称>] [--description <简介>] [--mov-only]
 *   check [<宠物 id> …]
 */
import { fileURLToPath } from 'node:url';

const [command, ...rest] = process.argv.slice(2);
const scripts = { build: './build.mjs', check: './check.mjs' };
if (!(command in scripts)) {
  console.error(
    '用法：pnpm pet:video build <素材目录> --id <宠物 id> | pnpm pet:video check [<宠物 id>]',
  );
  process.exit(1);
}
// 子脚本靠 `process.argv[1] === fileURLToPath(import.meta.url)` 判断是否直接运行；`URL.pathname` 是百分号编码的，
// Windows 上还带前导斜杠，含中文、空格的路径下永远不相等，子脚本就什么都不做。
process.argv = [
  process.argv[0],
  fileURLToPath(new URL(scripts[command], import.meta.url)),
  ...rest,
];
await import(scripts[command]);
