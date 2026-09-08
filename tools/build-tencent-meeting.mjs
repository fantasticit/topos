import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile, copyFile, mkdtemp, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'packages/topos-host/package.json'));
const { c } = require('tar');
const source = resolve(process.argv[2] ?? '');
const revision = '069867f7af86fef4f80cd9e9662bfef3886c92eb';
const version = '1.0.16-topos.1';
const go = process.env.TOPOS_GO_BINARY ?? 'go';
if (
  execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim() !== revision
) {
  throw new Error('腾讯会议源码必须固定到已核对的 v1.0.16 提交。');
}
// 只使用固定提交的导出，不把开发者工作树的其他改动带入发布物。
const temporary = await mkdtemp(join(tmpdir(), 'topos-tmeet-build-'));
const assets = join(root, 'packages/topos-connector-tencent-meeting/assets');
try {
  const archive = execFileSync('git', ['archive', revision], {
    cwd: source,
    maxBuffer: 16 * 1024 * 1024,
  });
  const sourceArchive = join(temporary, 'source.tar');
  await writeFile(sourceArchive, archive);
  const build = join(temporary, 'source');
  await mkdir(build);
  await require('tar').x({ file: sourceArchive, cwd: build });
  const proxy = join(build, 'internal/proxy/rest-proxy/proxy.go');
  const original = await readFile(proxy, 'utf8');
  const needle = 'opts := retry.DefaultOptions';
  if (original.split(needle).length !== 2) {
    throw new Error('上游请求实现已变化，必须重新评审补丁。');
  }
  await copyFile(
    join(assets, 'no-write-retry_test.go'),
    join(build, 'internal/proxy/rest-proxy/topos_retry_test.go'),
  );
  if (process.argv.includes('--red')) {
    execFileSync(go, ['test', './internal/proxy/rest-proxy', '-run', 'TestTopos', '-count=1'], {
      cwd: build,
      stdio: 'inherit',
    });
    throw new Error('上游意外通过负向用例，请重新核对。');
  }
  await writeFile(
    proxy,
    original.replace(
      needle,
      `${needle}\n\t// 象外：外部写入结果未知时不得自动重发。\n\tif method != http.MethodGet {\n\t\topts.MaxAttempts = 0\n\t}`,
    ),
  );
  execFileSync(go, ['test', './internal/proxy/rest-proxy', '-run', 'TestTopos', '-count=1'], {
    cwd: build,
    stdio: 'inherit',
  });
  const targets = [
    ['darwin', 'arm64', 'tmeet-macOS-AppleSilicon'],
    ['darwin', 'amd64', 'tmeet-macOS-Intel'],
    ['windows', 'amd64', 'tmeet-Windows-x86_64.exe'],
    ['linux', 'amd64', 'tmeet-Linux-x86_64'],
    ['linux', 'arm64', 'tmeet-Linux-ARM64'],
  ];
  const output = join(temporary, 'bin');
  await mkdir(output);
  const hashes = {};
  for (const [os, arch, name] of targets) {
    console.log(`构建 ${os}/${arch}`);
    execFileSync(
      go,
      [
        'build',
        '-trimpath',
        '-buildvcs=false',
        '-ldflags',
        `-s -w -X tmeet/cmd.Version=v${version}`,
        '-o',
        join(output, name),
        '.',
      ],
      {
        cwd: build,
        stdio: 'inherit',
        env: { ...process.env, GOOS: os, GOARCH: arch, CGO_ENABLED: '0' },
      },
    );
    hashes[name] = createHash('sha256')
      .update(await readFile(join(output, name)))
      .digest('hex');
  }
  const destination = join(assets, `tmeet-${version}.tgz`);
  await c(
    {
      gzip: true,
      file: destination,
      cwd: output,
      prefix: 'package/dist',
      portable: true,
      mtime: new Date(0),
    },
    targets.map((one) => one[2]),
  );
  await writeFile(
    join(assets, 'build.json'),
    `${JSON.stringify(
      {
        version,
        revision,
        go: execFileSync(go, ['version'], { encoding: 'utf8' }).trim(),
        archiveSha256: createHash('sha256')
          .update(await readFile(destination))
          .digest('hex'),
        binaries: hashes,
      },
      null,
      2,
    )}\n`,
  );
  console.log(destination);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
