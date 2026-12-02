import { chmod, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { assertPtyArtifact } from './pty-artifact-gate.mjs';

async function entries(directory) {
  try {
    return await readdir(directory);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

/** node-pty 的加载器先查 build，再查目标 prebuilds；发行物不能混入构建机的备用二进制。 */
export async function selectNativeDependencies(root, target) {
  const dependency = path.join(root, 'node_modules', 'node-pty');
  if ((await entries(dependency)).length === 0) {
    return;
  }
  const prebuilt = (await entries(path.join(dependency, 'prebuilds', target))).some((name) =>
    name.endsWith('.node'),
  );
  const localBuild =
    target === `${process.platform}-${process.arch}` &&
    (await entries(path.join(dependency, 'build', 'Release'))).some((name) =>
      name.endsWith('.node'),
    );
  if (!prebuilt && !localBuild) {
    throw new Error(`目标 ${target} 缺少 node-pty 原生运行文件，请先安装或构建目标平台依赖。`);
  }
  const directory = path.join(dependency, prebuilt ? `prebuilds/${target}` : 'build/Release');
  if (target.startsWith('darwin-')) {
    await chmod(path.join(directory, 'spawn-helper'), 0o755);
  }
  const foreign = (await entries(path.join(dependency, 'prebuilds'))).filter(
    (name) => name !== target,
  );
  const removed = ['deps', 'third_party', ...foreign.map((name) => path.join('prebuilds', name))];
  if (prebuilt) {
    removed.push('build');
  }
  await Promise.all(
    removed.map((name) => rm(path.join(dependency, name), { recursive: true, force: true })),
  );
  await assertPtyArtifact(root, target, directory);
}
