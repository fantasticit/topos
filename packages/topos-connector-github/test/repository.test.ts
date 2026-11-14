import { describe, expect, it } from 'vitest';

import { githubRemote, distinctRepositories } from '@/repository.js';

describe('识别当前仓库的 GitHub 远端', () => {
  it('合并同一仓库的 HTTPS 和 SSH 远端，保留不同仓库供选择', () => {
    expect(
      distinctRepositories([
        'https://github.com/Example/Project.git',
        `git${'@'}github.com:example/project.git`,
        `ssh://git${'@'}github.com/example/fork.git`,
      ]),
    ).toEqual(['Example/Project', 'example/fork']);
  });

  it('拒绝仿冒域名、代理路径和以命令为前缀的地址', () => {
    for (const value of [
      'https://github.com.attacker.com/example/project.git',
      'https://github.com/extra/example/project',
      `ext::git${'@'}github.com:example/project`,
      'https://github.com:8443/example/project',
    ]) {
      expect(githubRemote(value)).toBeUndefined();
    }
  });
});
