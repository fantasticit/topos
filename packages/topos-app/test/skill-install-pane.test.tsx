/**
 * **界面上的「上传安装技能」。**
 *
 * 用户的原话是：让他上传 zip / tar.gz，后台解压，也可以指定一个已有目录。
 * 那条路上有四个必须成立的判据，本文件逐条守住：
 *
 *  1. **后缀不认就当场拒**，一个字节都不往外发（不是传完再报错）；
 *  2. **预览「会装成什么名字」**，与真正装出来的那个名字同源；
 *  3. **同名已存在时不默认覆盖**——技能是用户自己攒的东西，要覆盖得他明确点头；
 *  4. **失败时把宿主那句话原样给出来**。那些消息是专门写给用户看的
 *     （「找不到 SKILL.md，两种拼法与两种位置都试过了」），另写一套等于把
 *     唯一有用的部分丢掉。
 *
 * 判据都落在结构与调用参数上，不断言文案；唯一比对字符串的那条恰恰是"原样透传"
 * 本身——它比的是**上游给的那一串**，不是本包写死的一句话。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConnectorsPane } from '@/AppPanes.js';
import type { SkillInstallRequest } from '@/skill-install.js';

afterEach(() => {
  cleanup();
  delete window.__TOPOS_PICK_FOLDER;
});

function archive(name: string, text = '# 技能\n'): File {
  return new File([text], name, { type: 'application/gzip' });
}

function query(selector: string): HTMLElement | null {
  return document.querySelector(selector);
}

async function openInstaller(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(document.querySelector('[data-tab="skills"]')!);
  await user.click(query('[data-install-skill]')!);
  await waitFor(() => {
    expect(query('[data-skill-installer]')).not.toBeNull();
  });
}

function pane(props: Record<string, unknown>) {
  return <ConnectorsPane skills={[{ name: 'research' }]} {...props} />;
}

function choose(file: File): void {
  fireEvent.change(query('[data-skill-archive-input]') as Element, { target: { files: [file] } });
}

describe('入口', () => {
  it('宿主给不出安装能力就不摆这个入口——摆了就是一个点了必然失败的按钮', async () => {
    const user = userEvent.setup();
    render(pane({}));
    await user.click(document.querySelector('[data-tab="skills"]')!);
    expect(query('[data-install-skill]')).toBeNull();
  });

  it('给了就摆，点开是一个安装面板', async () => {
    const user = userEvent.setup();
    render(pane({ onInstallSkill: vi.fn() }));
    await openInstaller(user);
  });
});

describe('选一个压缩包', () => {
  it('后缀不认就当场拒，且点安装也发不出去', async () => {
    const user = userEvent.setup();
    const install = vi.fn();
    render(pane({ onInstallSkill: install }));
    await openInstaller(user);

    choose(archive('坏东西.rar'));
    await waitFor(() => {
      expect(query('[data-skill-install-refused]')).not.toBeNull();
    });
    await user.click(query('[data-skill-install-go]')!);
    expect(install).not.toHaveBeenCalled();
  });

  it('认得的后缀给出「将装成什么名字」的预览', async () => {
    const user = userEvent.setup();
    render(pane({ onInstallSkill: vi.fn() }));
    await openInstaller(user);

    choose(archive('charts.tar.gz'));
    await waitFor(() => {
      expect(query('[data-skill-install-preview]')?.dataset.skillInstallPreview).toBe('charts');
    });
    expect(query('[data-skill-install-refused]')).toBeNull();
  });

  it('装的时候把文件内容按 base64 交出去，缺省不覆盖', async () => {
    const user = userEvent.setup();
    const seen: SkillInstallRequest[] = [];
    render(
      pane({
        onInstallSkill: async (request: SkillInstallRequest) => {
          seen.push(request);
          return ['charts'];
        },
      }),
    );
    await openInstaller(user);

    choose(archive('charts.tar.gz', '包的内容'));
    await waitFor(() => {
      expect(query('[data-skill-install-preview]')).not.toBeNull();
    });
    await user.click(query('[data-skill-install-go]')!);

    await waitFor(() => {
      expect(seen).toHaveLength(1);
    });
    const request = seen[0];
    expect(request?.kind).toBe('archive');
    expect(request?.force).toBe(false);
    if (request?.kind === 'archive') {
      expect(request.fileName).toBe('charts.tar.gz');
      expect(Buffer.from(request.base64Bytes, 'base64').toString('utf8')).toBe('包的内容');
    }
  });
});

describe('同名已经装过', () => {
  const installed = [{ name: 'research' }, { name: 'charts' }];

  it('不点头就装不下去——默认覆盖会把用户自己改过的技能抹掉', async () => {
    const user = userEvent.setup();
    const install = vi.fn();
    render(<ConnectorsPane skills={installed} onInstallSkill={install} />);
    await openInstaller(user);

    choose(archive('charts.zip'));
    await waitFor(() => {
      expect(query('[data-skill-overwrite]')).not.toBeNull();
    });
    await user.click(query('[data-skill-install-go]')!);
    expect(install).not.toHaveBeenCalled();
  });

  it('明确勾了覆盖之后才发出去，且这一次才带 force', async () => {
    const user = userEvent.setup();
    const seen: SkillInstallRequest[] = [];
    render(
      <ConnectorsPane
        skills={installed}
        onInstallSkill={async (request) => {
          seen.push(request);
          return ['charts'];
        }}
      />,
    );
    await openInstaller(user);

    choose(archive('charts.zip'));
    await waitFor(() => {
      expect(query('[data-skill-overwrite]')).not.toBeNull();
    });
    await user.click(query('[data-skill-overwrite] input') ?? query('[data-skill-overwrite]')!);
    await user.click(query('[data-skill-install-go]')!);

    await waitFor(() => {
      expect(seen).toHaveLength(1);
    });
    expect(seen[0]?.force).toBe(true);
  });

  it('不撞名时根本不出现覆盖那一格', async () => {
    const user = userEvent.setup();
    render(<ConnectorsPane skills={installed} onInstallSkill={vi.fn()} />);
    await openInstaller(user);

    choose(archive('别的.zip'));
    await waitFor(() => {
      expect(query('[data-skill-install-preview]')).not.toBeNull();
    });
    expect(query('[data-skill-overwrite]')).toBeNull();
  });
});

describe('装完之后', () => {
  it('把装上了哪几个说出来——一个包可能含多份技能', async () => {
    const user = userEvent.setup();
    render(pane({ onInstallSkill: async () => ['甲', '乙'] }));
    await openInstaller(user);

    choose(archive('一批.zip'));
    await waitFor(() => {
      expect(query('[data-skill-install-preview]')).not.toBeNull();
    });
    await user.click(query('[data-skill-install-go]')!);

    await waitFor(() => {
      expect(query('[data-skill-installed-names]')?.dataset.skillInstalledNames).toBe('甲,乙');
    });
  });

  it('失败时把上游那句话原样摆出来，不换成一句通用的', async () => {
    const user = userEvent.setup();
    const message = '这个源里没有找到 SKILL.md（小写 skill.md 也认）：/tmp/charts.zip。';
    render(
      pane({
        onInstallSkill: async () => {
          throw new Error(message);
        },
      }),
    );
    await openInstaller(user);

    choose(archive('charts.zip'));
    await waitFor(() => {
      expect(query('[data-skill-install-preview]')).not.toBeNull();
    });
    await user.click(query('[data-skill-install-go]')!);

    await waitFor(() => {
      expect(query('[data-skill-install-error]')?.dataset.skillInstallError).toBe(message);
    });
  });
});

describe('指定一个已有目录', () => {
  it('挑完目录就能直接装，发出去的是目录路径而不是字节', async () => {
    const user = userEvent.setup();
    const seen: SkillInstallRequest[] = [];
    window.__TOPOS_PICK_FOLDER = async () => '/Users/me/我的技能';
    render(
      pane({
        onInstallSkill: async (request: SkillInstallRequest) => {
          seen.push(request);
          return ['我的技能'];
        },
      }),
    );
    await openInstaller(user);

    await user.click(query('[data-skill-pick-folder]')!);
    await waitFor(() => {
      expect(query('[data-skill-install-source]')?.dataset.skillInstallSource).toBe(
        '/Users/me/我的技能',
      );
    });
    await user.click(query('[data-skill-install-go]')!);

    await waitFor(() => {
      expect(seen).toHaveLength(1);
    });
    expect(seen[0]).toEqual({ kind: 'folder', source: '/Users/me/我的技能', force: false });
  });

  it('选目录被取消时什么都不发生——不该留下一个空的待装项', async () => {
    const user = userEvent.setup();
    const install = vi.fn();
    window.__TOPOS_PICK_FOLDER = async () => undefined;
    render(pane({ onInstallSkill: install }));
    await openInstaller(user);

    await user.click(query('[data-skill-pick-folder]')!);
    await user.click(query('[data-skill-install-go]')!);
    expect(install).not.toHaveBeenCalled();
  });
});
