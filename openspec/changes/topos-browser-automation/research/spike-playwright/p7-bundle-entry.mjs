// 探针 7 的打包入口：只用到 chromium 的持久上下文。
// 由 p7-bundle.sh 用 esbuild 打成单文件，再挪到没有 node_modules 的目录里运行。
// 运行：node <产物>.cjs <userDataDir>
// 不用顶层 await：esbuild 的 cjs 输出格式不支持。
import { chromium } from 'playwright-core';

const CHROME =
  process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

async function main(userDataDir) {
  if (!userDataDir) {
    throw new Error('用法：node <产物>.cjs <userDataDir>');
  }
  const ctx = await chromium.launchPersistentContext(userDataDir, {
    executablePath: CHROME,
    headless: false,
    viewport: null,
    ignoreDefaultArgs: true,
    args: [
      `--user-data-dir=${userDataDir}`,
      '--remote-debugging-pipe',
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });
  try {
    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.goto('data:text/html,<title>bundled</title><button>ok</button>');
    const snapshot = await page.ariaSnapshot({ mode: 'ai' });
    process.stdout.write(`title=${await page.title()}\nsnapshot=${snapshot}\n`);
  } finally {
    await ctx.close();
  }
}

main(process.argv[2]).catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exitCode = 1;
});
