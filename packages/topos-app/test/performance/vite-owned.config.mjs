import process from 'node:process';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import base from '../../vite.config.ts';
import { connectSidecar, redeemBootstrap, toposHostPlugin } from '../../vite-plugin-host.ts';
import { closeOwnedHost } from './lifecycle.mjs';

const hostRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../topos-host');
let connection;
let launched;
async function open() {
  const [main, endpoint, credential] = await Promise.all(
    ['main', 'daemon-endpoint', 'bootstrap-credential'].map(
      (name) => import(pathToFileURL(path.join(hostRoot, `dist/${name}.js`)).href),
    ),
  );
  connection = await connectSidecar({
    runtime: {
      resolveHome: () => main.resolveStartup([], process.env).home,
      readEndpoint: endpoint.readDaemonEndpoint,
      failureMessage: credential.bootstrapFailureMessage,
      bootstrapPath: credential.BOOTSTRAP_PATH,
      bootstrapHeader: credential.BOOTSTRAP_HEADER,
    },
    launch() {
      const child = spawn(process.execPath, [path.join(hostRoot, 'bin/topos-host.mjs')], {
        cwd: hostRoot,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      launched = { child, reused: false };
      child.stdout.pipe(process.stdout, { end: false });
      child.stderr.pipe(process.stderr, { end: false });
      let gone;
      child.once('exit', (code, signal) => {
        gone = `code=${code} signal=${signal}`;
      });
      child.once('error', (error) => {
        gone = error.message;
      });
      return { child, pid: child.pid, exited: () => gone };
    },
    log: (line) => process.stderr.write(`${line}\n`),
    redeem: (port, value) =>
      redeemBootstrap({
        bootstrapHeader: credential.BOOTSTRAP_HEADER,
        bootstrapPath: credential.BOOTSTRAP_PATH,
        port,
        ...(value === undefined ? {} : { credential: value }),
      }),
  });
  return connection;
}
export default {
  ...base,
  plugins: [
    ...base.plugins.flat(Infinity).filter((plugin) => plugin?.name !== 'topos-host'),
    toposHostPlugin({ open }),
    {
      name: 'r27g-host-owner',
      api: {
        close: async () => {
          const result = await closeOwnedHost(launched ?? connection);
          console.log(`R27g lifecycle ${JSON.stringify(result)}`);
        },
      },
    },
  ],
};
