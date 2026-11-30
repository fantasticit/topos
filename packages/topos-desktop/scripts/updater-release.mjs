import { PRODUCT_NAME } from './product-name.mjs';
/** 只处理公开配置和已签名产物；私钥仅由 Tauri 从构建进程环境读取。 */
import { readFile, writeFile, readdir, copyFile, mkdir } from 'node:fs/promises';
import { resolve, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const root = fileURLToPath(new URL('../../../', import.meta.url));
const desktop = join(root, 'packages/topos-desktop');
export function updaterConfig(repositoryUrl, publicKey, signing, updateEndpoint) {
  if (signing && !publicKey?.trim()) {
    throw new Error('已配置签名私钥但缺少 TAURI_SIGNING_PUBLIC_KEY，请配置仓库变量。');
  }
  return {
    bundle: { createUpdaterArtifacts: signing },
    plugins: {
      updater: {
        pubkey: publicKey?.trim() ?? '',
        endpoints: publicKey?.trim()
          ? [
              updateEndpoint ??
                `${repositoryUrl.replace(/\/$/, '')}/releases/latest/download/latest.json`,
            ]
          : [],
      },
    },
  };
}
async function configure() {
  const brand = JSON.parse(await readFile(join(root, 'distribution/topos-brand.json'), 'utf8'));
  const config = updaterConfig(
    brand.releaseRepository ?? brand.repositoryUrl,
    process.env.TAURI_SIGNING_PUBLIC_KEY,
    process.env.TOPOS_UPDATE_SIGNING === 'true',
    brand.updateEndpoint,
  );
  await mkdir(join(desktop, '.build-stamps'), { recursive: true });
  await writeFile(join(desktop, '.build-stamps/updater.conf.json'), JSON.stringify(config));
  process.stdout.write(
    config.bundle.createUpdaterArtifacts
      ? '已启用签名更新产物。\n'
      : '未配置签名私钥：仅生成普通安装包与 SHA256 校验清单。\n',
  );
}
async function filesUnder(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((one) =>
        one.isDirectory() ? filesUnder(join(directory, one.name)) : [join(directory, one.name)],
      ),
    )
  ).flat();
}
export function updaterPlatform(label) {
  const [os, arch] = label.split('-');
  return `${{ macos: 'darwin', windows: 'windows', linux: 'linux' }[os]}-${arch === 'arm64' ? 'aarch64' : 'x86_64'}`;
}
async function collect() {
  if (process.env.TOPOS_UPDATE_SIGNING !== 'true') {
    return;
  }
  const {
    TOPOS_TARGET_TRIPLE: triple,
    RELEASE_PLATFORM: label,
    RELEASE_VERSION: version,
  } = process.env;
  const directory = join(desktop, `src-tauri/target/${triple}/release/bundle`);
  const files = await filesUnder(directory);
  let suffix = '.AppImage';
  if (label.startsWith('macos')) {
    suffix = '.app.tar.gz';
  } else if (label.startsWith('windows')) {
    suffix = '.exe';
  }
  const candidates = files.filter((path) => path.endsWith(suffix) && files.includes(`${path}.sig`));
  if (candidates.length !== 1) {
    throw new Error(`缺少唯一签名更新包：${label}`);
  }
  const source = candidates[0];
  const name = `${PRODUCT_NAME}-${version}-${label}${suffix}`;
  const output = join(root, 'release-assets');
  await copyFile(source, join(output, name));
  await copyFile(`${source}.sig`, join(output, `${name}.sig`));
  const signature = (await readFile(`${source}.sig`, 'utf8')).trim();
  const brand = JSON.parse(await readFile(join(root, 'distribution/topos-brand.json'), 'utf8'));
  const url = `${brand.releaseRepository ?? brand.repositoryUrl}/releases/download/v${version}/${encodeURIComponent(name)}`;
  await writeFile(
    join(output, `updater-${label}.json`),
    JSON.stringify({ [updaterPlatform(label)]: { signature, url } }),
  );
}
export function releaseManifest(version, platforms, notes = '', date = new Date().toISOString()) {
  if (!Object.keys(platforms).length) {
    throw new Error('签名平台列表为空，禁止发布更新清单。');
  }
  return { version, notes, pub_date: date, platforms };
}
async function manifest() {
  if (!process.argv[3]) {
    throw new Error('请显式指定发布文件目录。');
  }
  const directory = resolve(process.argv[3]);
  const names = await readdir(directory);
  const fragments = names.filter((name) => /^updater-.*\.json$/.test(name));
  if (fragments.length) {
    const platforms = Object.assign(
      {},
      ...(await Promise.all(
        fragments.map(async (name) => JSON.parse(await readFile(join(directory, name), 'utf8'))),
      )),
    );
    await writeFile(
      join(directory, 'latest.json'),
      JSON.stringify(releaseManifest(process.env.RELEASE_VERSION, platforms), null, 2),
    );
  }
  const payloads = names.filter(
    (name) => !/^updater-.*\.json$/.test(name) && name !== 'SHA256SUMS.txt',
  );
  const lines = await Promise.all(
    payloads.sort().map(
      async (name) =>
        `${createHash('sha256')
          .update(await readFile(join(directory, name)))
          .digest('hex')}  ${basename(name)}`,
    ),
  );
  await writeFile(join(directory, 'SHA256SUMS.txt'), `${lines.join('\n')}\n`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const action = { configure, collect, manifest }[process.argv[2]];
  if (!action) {
    throw new Error('请指定 configure、collect 或 manifest。');
  }
  await action();
}
