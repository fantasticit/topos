/** Topos 的 Windows ACL 多目录命令行入口。 */
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

import { AclSandbox, tempWriteSid, workspaceWriteSid } from '@deepseek-ai/dsh-sandbox-windows-acl';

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

async function run(parsed) {
  requireDirectory('--workspace', parsed.workspace);
  requireDirectory('--temp', parsed.temp);
  parsed.writable.forEach((target) => requireDirectory('--writable', target));

  const confinedMode = parsed.writable.length === 0 ? 'read-only' : 'workspace-write';
  const privateTemp =
    parsed.mode === 'workspace-write' ? mkdtempSync(path.join(parsed.temp, 'topos-')) : null;
  const writeSid =
    confinedMode === 'workspace-write' ? workspaceWriteSid(parsed.workspace) : undefined;
  const sandbox = new AclSandbox({
    writableDirs: parsed.writable,
    tempDir: privateTemp,
    mode: confinedMode,
    ...(writeSid === undefined ? {} : { writeSid }),
    ...(privateTemp === null ? {} : { tempWriteSid: tempWriteSid(privateTemp) }),
  });
  try {
    await sandbox.init();
    if (privateTemp !== null) {
      process.env.TMP = privateTemp;
      process.env.TEMP = privateTemp;
    }
    return (
      await sandbox.spawn({ command: parsed.command, args: parsed.args, stdio: 'inherit' }).wait()
    ).exitCode;
  } finally {
    sandbox.dispose();
    if (privateTemp !== null) {
      rmSync(privateTemp, { recursive: true, force: true });
    }
  }
}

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
