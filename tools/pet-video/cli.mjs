/**
 * `pnpm pet:video <build|check> …`：桌宠视频素材管线入口。
 *   build <素材目录> --id <宠物 id> [--name <名称>] [--description <简介>] [--mov-only]
 *   check [<宠物 id> …]
 */
const [command, ...rest] = process.argv.slice(2);
const scripts = { build: './build.mjs', check: './check.mjs' };
if (!(command in scripts)) {
  console.error(
    '用法：pnpm pet:video build <素材目录> --id <宠物 id> | pnpm pet:video check [<宠物 id>]',
  );
  process.exit(1);
}
process.argv = [process.argv[0], new URL(scripts[command], import.meta.url).pathname, ...rest];
await import(scripts[command]);
