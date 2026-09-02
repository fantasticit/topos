/** Topos 的 Windows ACL 多目录命令行入口。 */
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  AclSandbox,
  AclWriteGrant,
  tempWriteSid,
  workspaceWriteSid,
} from '@deepseek-ai/dsh-sandbox-windows-acl';

const SIGNATURE = 'windows-acl-run';
const FAILURE_EXIT = 127;

class RunnerFailure extends Error {}

function fail(detail) {
  process.stderr.write(`${SIGNATURE}: ${detail}\n`);
  throw new RunnerFailure(detail);
}

function valueAfter(raw, index, option) {
  const value = raw[index + 1];
  return value === undefined ? fail(`missing value after ${option}`) : value;
}

function parseArgs(raw) {
  let workspace;
  let temp;
  let mode;
  const writable = [];
  let index = 0;
  for (; index < raw.length; index += 2) {
    const option = raw[index];
    if (option === '--') {
      index += 1;
      break;
    }
    const value = valueAfter(raw, index, option ?? 'unknown option');
    if (option === '--workspace') {
      workspace = value;
    } else if (option === '--temp') {
      temp = value;
    } else if (option === '--writable') {
      writable.push(value);
    } else if (option === '--mode' && (value === 'read-only' || value === 'workspace-write')) {
      mode = value;
    } else {
      fail(`unknown argument: ${String(option)}`);
    }
  }
  const command = raw[index];
  if (workspace === undefined) {
    fail('missing --workspace');
  }
  if (temp === undefined) {
    fail('missing --temp');
  }
  if (mode === undefined) {
    fail('missing or unknown --mode');
  }
  if (command === undefined) {
    fail('missing command after --');
  }
  return { workspace, temp, mode, writable, command, args: raw.slice(index + 1) };
}

function requireDirectory(label, target) {
  if (!existsSync(target) || !statSync(target).isDirectory()) {
    fail(`${label} is not an existing directory: ${target}`);
  }
}

function sameDirectory(left, right) {
  return path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
}

function reportCleanup(error) {
  process.stderr.write(
    `${SIGNATURE}: cleanup: ${error instanceof Error ? error.message : String(error)}\n`,
  );
}

function cleanup(actions, report = reportCleanup) {
  for (const action of actions) {
    try {
      action();
    } catch (error) {
      report(error);
    }
  }
}

function prepareGrants(parsed, dependencies, extras, privateTemp, grants) {
  const WriteGrant = dependencies.AclWriteGrant ?? AclWriteGrant;
  const deriveTempSid = dependencies.tempWriteSid ?? tempWriteSid;
  const deriveWorkspaceSid = dependencies.workspaceWriteSid ?? workspaceWriteSid;
  const workspaceSid =
    parsed.mode === 'workspace-write' ? deriveWorkspaceSid(parsed.workspace) : undefined;
  const transientSid = privateTemp === null ? undefined : deriveTempSid(privateTemp);
  grants.workspaceSid = workspaceSid;
  grants.transientSid = transientSid;
  grants.workspaceGrant = workspaceSid === undefined ? undefined : WriteGrant.create(workspaceSid);
  grants.workspaceGrant?.add(parsed.workspace, true);
  grants.transientGrant = transientSid === undefined ? undefined : WriteGrant.create(transientSid);
  extras.forEach((target) => grants.transientGrant?.add(target));
  if (parsed.mode === 'workspace-write' && privateTemp !== null) {
    grants.transientGrant?.add(privateTemp);
  }
}

function createSandbox(parsed, dependencies, grants, privateTemp) {
  const Sandbox = dependencies.AclSandbox ?? AclSandbox;
  const confinedMode =
    grants.workspaceSid === undefined && grants.transientSid === undefined
      ? 'read-only'
      : 'workspace-write';
  const writeSid = grants.workspaceSid ?? grants.transientSid;
  const privateTempSid = grants.workspaceSid === undefined ? undefined : grants.transientSid;
  return new Sandbox({
    writableDirs: parsed.writable,
    tempDir: parsed.mode === 'workspace-write' ? privateTemp : null,
    mode: confinedMode,
    ...(writeSid === undefined ? {} : { writeSid }),
    ...(privateTempSid === undefined ? {} : { tempWriteSid: privateTempSid }),
    manageDacls: false,
  });
}

export async function run(parsed, dependencies = {}) {
  const makeTemp = dependencies.mkdtempSync ?? mkdtempSync;
  const remove = dependencies.rmSync ?? rmSync;
  const report = dependencies.reportCleanup ?? reportCleanup;
  requireDirectory('--workspace', parsed.workspace);
  requireDirectory('--temp', parsed.temp);
  parsed.writable.forEach((target) => requireDirectory('--writable', target));

  const extras = parsed.writable.filter((target) => !sameDirectory(target, parsed.workspace));
  const needsTransientGrant = extras.length > 0 || parsed.mode === 'workspace-write';
  const privateTemp = needsTransientGrant ? makeTemp(path.join(parsed.temp, 'topos-')) : null;
  const grants = {};
  let sandbox;
  try {
    prepareGrants(parsed, dependencies, extras, privateTemp, grants);
    sandbox = createSandbox(parsed, dependencies, grants, privateTemp);
    await sandbox.init();
    if (parsed.mode === 'workspace-write' && privateTemp !== null) {
      process.env.TMP = privateTemp;
      process.env.TEMP = privateTemp;
    }
    return (
      await sandbox.spawn({ command: parsed.command, args: parsed.args, stdio: 'inherit' }).wait()
    ).exitCode;
  } finally {
    cleanup(
      [
        () => sandbox?.dispose(),
        () => grants.transientGrant?.dispose(),
        () => grants.workspaceGrant?.dispose(),
        () => {
          if (privateTemp !== null) {
            remove(privateTemp, { recursive: true, force: true });
          }
        },
      ],
      report,
    );
  }
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  run(parseArgs(process.argv.slice(2))).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    (error) => {
      if (!(error instanceof RunnerFailure)) {
        process.stderr.write(
          `${SIGNATURE}: ${error instanceof Error ? error.message : String(error)}\n`,
        );
      }
      process.exitCode = FAILURE_EXIT;
    },
  );
}
