import { execFileSync } from 'node:child_process';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUILTIN_EXPERT_PACKAGES_DIR } from '@/index';

describe('导入脚本的宿主边界', () => {
  it('求职搜索只使用显式服务地址，不探测本机端口', () => {
    const script = path.join(
      BUILTIN_EXPERT_PACKAGES_DIR,
      'job-hunt/skills/job-search/scripts/discover_proxy.py',
    );
    const code = [
      'import runpy, socket',
      'def forbidden(*args, **kwargs): raise AssertionError("unexpected network")',
      `module = runpy.run_path(${JSON.stringify(script)})`,
      'socket.socket = forbidden',
      'print(module["get_service_proxy_url"]())',
    ].join('\n');
    const output = execFileSync('python3', ['-c', code], {
      encoding: 'utf8',
      env: { ...process.env, TOPOS_JOB_SEARCH_URL: 'http://127.0.0.1:18421' },
    });

    expect(output.trim()).toBe('http://127.0.0.1:18421');
  });
});
