import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

async function productionExportNames(resolveDir, specifier) {
  // 独立进程固定生产条件，既不污染构建器环境，也不受其 require 缓存影响。
  const script = `const {createRequire}=require('node:module');
    const value=createRequire(${JSON.stringify(path.join(resolveDir, 'package.json'))})(${JSON.stringify(specifier)});
    const names=Object.keys(value).filter(name=>name!=='__esModule');
    if(!value.__esModule&&!names.includes('default'))names.push('default');
    process.stdout.write(JSON.stringify(names));`;
  const { stdout } = await exec(process.execPath, ['--conditions=browser', '-e', script], {
    env: { ...process.env, NODE_ENV: 'production' },
  });
  return JSON.parse(stdout);
}

/** 构建时只求值列明的公共运行库，不求值插件源码。 */
export function sharedUiDependencies(root) {
  const requirements = new Map();
  let sdk;
  async function sdkOf() {
    if (sdk === undefined) {
      const require = createRequire(path.join(root, 'package.json'));
      const manifestPath = require.resolve('@topos/ui-extension/package.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      const entry = manifest.exports?.['./shared-runtime']?.import;
      if (typeof entry !== 'string') {
        throw new Error('插件需要支持共享界面依赖协议的 @topos/ui-extension。');
      }
      const file = path.resolve(path.dirname(manifestPath), entry);
      sdk = { file, module: await import(pathToFileURL(file).href) };
    }
    return sdk;
  }
  return {
    name: 'topos-shared-ui-dependencies',
    setup(build) {
      build.onResolve({ filter: /^(react|react-dom|antd)(\/|$)/ }, async (args) => {
        const shared = await sdkOf();
        if (!shared.module.SHARED_UI_SPECIFIERS.includes(args.path)) {
          throw new Error(`共享界面依赖不支持内部导入 ${args.path}，请使用公开包入口。`);
        }
        const require = createRequire(path.join(args.resolveDir || root, 'package.json'));
        const packageName = args.path.split('/')[0];
        const manifest = JSON.parse(
          await readFile(require.resolve(`${packageName}/package.json`), 'utf8'),
        );
        if (typeof manifest.version !== 'string' || !/^\d+\.\d+\.\d+/u.test(manifest.version)) {
          throw new Error(`共享界面依赖 ${packageName} 未提供有效的精确版本。`);
        }
        const previous = requirements.get(args.path);
        if (previous !== undefined && previous.version !== manifest.version) {
          throw new Error(`插件依赖树要求多份 ${args.path}，请统一依赖版本后构建。`);
        }
        if (previous === undefined) {
          // 先同步认领版本，后等待枚举；并发消费者不能越过尚未完成的版本登记。
          requirements.set(args.path, {
            version: manifest.version,
            names: productionExportNames(args.resolveDir || root, args.path),
          });
        }
        await requirements.get(args.path).names;
        return { path: args.path, namespace: 'topos-shared-ui' };
      });
      build.onLoad({ filter: /.*/, namespace: 'topos-shared-ui' }, async (args) => {
        const shared = await sdkOf();
        const { version, names } = requirements.get(args.path);
        const lines = (await names).map((name, index) => {
          const request = [args.path, version, [name], shared.module.SHARED_UI_RUNTIME_ABI];
          // 每个导出独立校验，未引用的导出可摇树移除，不能要求宿主提供 Node 专属导出。
          return `const export${index} = /* @__PURE__ */ (() => requireSharedUiModule(${request.map((value) => JSON.stringify(value)).join(',')})[${JSON.stringify(name)}])(); export { export${index} as ${JSON.stringify(name)} };`;
        });
        return {
          contents: `import { requireSharedUiModule } from ${JSON.stringify(shared.file)};\n${lines.join('\n')}`,
          loader: 'js',
          resolveDir: root,
        };
      });
    },
  };
}
