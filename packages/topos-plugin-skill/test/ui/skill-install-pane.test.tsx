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

import { SkillPane } from '@/ui/SkillPane.js';
import type { InstallSkill } from '@/ui/skill-install.js';
import { maxInlineUploadBytes } from '@topos/core/protocol';
import type { SkillInstallRequest } from '@/ui/skill-install.js';

let pickDirectory: (() => Promise<string | undefined>) | undefined;
let pickArchive: (() => Promise<string | undefined>) | undefined;

afterEach(() => {
  cleanup();
  pickDirectory = undefined;
  pickArchive = undefined;
});

function archive(name: string, text = '# 技能\n'): File {
  return new File([text], name, { type: 'application/gzip' });
}

function query(selector: string): HTMLElement | null {
  return document.querySelector(selector);
}

async function openInstaller(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(query('[data-install-skill]')!);
  await waitFor(() => {
    expect(query('[data-skill-installer]')).not.toBeNull();
  });
}

function pane(props: Record<string, unknown>) {
  return <Pane skills={[{ name: 'research' }]} {...props} />;
}

function choose(file: File): void {
  fireEvent.change(query('[data-skill-archive-input]') as Element, { target: { files: [file] } });
}

describe('入口', () => {
  it('宿主给不出安装能力就不摆这个入口——摆了就是一个点了必然失败的按钮', async () => {
    render(pane({}));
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
    render(<Pane skills={installed} onInstallSkill={install} />);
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
      <Pane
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
    render(<Pane skills={installed} onInstallSkill={vi.fn()} />);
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
    pickDirectory = async () => '/Users/me/我的技能';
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
    expect(seen[0]).toEqual({ kind: 'path', source: '/Users/me/我的技能', force: false });
  });

  it('选压缩包也走原生对话框：发出去的是路径，内容一个字节都不读', async () => {
    const user = userEvent.setup();
    const seen: SkillInstallRequest[] = [];
    pickArchive = async () => 'C:\\Users\\me\\charts.zip';
    render(
      pane({
        onInstallSkill: async (request: SkillInstallRequest) => {
          seen.push(request);
          return ['charts'];
        },
      }),
    );
    await openInstaller(user);

    await user.click(query('[data-skill-pick-archive]')!);
    // 路径也预览得出会装成什么名字：`archiveBaseName` 剥两种分隔符。
    await waitFor(() => {
      expect(query('[data-skill-install-source]')?.dataset.skillInstallSource).toBe(
        'C:\\Users\\me\\charts.zip',
      );
    });
    await user.click(query('[data-skill-install-go]')!);

    await waitFor(() => {
      expect(seen).toHaveLength(1);
    });
    // **这一条是本次修复的核心**：有路径就不该出现 base64。
    expect(seen[0]).toEqual({ kind: 'path', source: 'C:\\Users\\me\\charts.zip', force: false });
  });

  /**
   * 路径来的压缩包同样要过撞名闸：撞了就不许直接装，与上传那条一视同仁。
   * 少了这一条，换条路进来就能静默覆盖用户改过的技能。
   */
  it('路径来的压缩包撞上同名时，不勾覆盖装不出去', async () => {
    const user = userEvent.setup();
    const install = vi.fn();
    pickArchive = async () => '/Users/me/charts.zip';
    render(pane({ skills: [{ name: 'charts' }], onInstallSkill: install }));
    await openInstaller(user);

    await user.click(query('[data-skill-pick-archive]')!);
    await waitFor(() => {
      expect(query('[data-skill-overwrite]')).not.toBeNull();
    });
    await user.click(query('[data-skill-install-go]')!);
    expect(install).not.toHaveBeenCalled();
  });

  /** 原生对话框认不出的后缀，与上传那条同一句话拒掉——判据本来就是同一个函数。 */
  it('路径的后缀不认时当场拒，不发出去', async () => {
    const user = userEvent.setup();
    const install = vi.fn();
    pickArchive = async () => '/Users/me/notes.txt';
    render(pane({ onInstallSkill: install }));
    await openInstaller(user);

    await user.click(query('[data-skill-pick-archive]')!);
    await waitFor(() => {
      expect(query('[data-skill-install-refused]')).not.toBeNull();
    });
    await user.click(query('[data-skill-install-go]')!);
    expect(install).not.toHaveBeenCalled();
  });

  /**
   * **单独部署成网页时，这条按钮仍然要能用。**
   *
   * 页面不一定跑在 Tauri 里：开发服是浏览器，app 也可能被单独部署。那时没有
   * `pick_file` 这条 invoke，唯一的出路是退回 `<input type="file">` ——内容读成
   * base64 走控制面，慢一些，但装得上。
   *
   * 这一条钉的是**回退真的发生**。少了它，"没有原生对话框"这一支就只剩类型上
   * 成立：点下去什么都不发生，而没有任何用例会红。
   */
  it('没有原生对话框时，点按钮退回网页文件框', async () => {
    const user = userEvent.setup();
    const clicked = vi.spyOn(HTMLInputElement.prototype, 'click');
    try {
      render(pane({ onInstallSkill: vi.fn() }));
      await openInstaller(user);

      await user.click(query('[data-skill-pick-archive]')!);
      await waitFor(() => {
        expect(clicked).toHaveBeenCalled();
      });
    } finally {
      clicked.mockRestore();
    }
  });

  /**
   * **网页回退那条有天花板，而撞上去的代价是整个界面掉线。**
   *
   * 控制面收到超过 `MAX_CONTROL_MESSAGE_BYTES` 的消息时会关掉连接（RFC 6455 的
   * 1009，且一条永不结束的消息除了断开没有别的止损办法）。但控制面是页面**唯一**
   * 那条连接——断了不只是这次安装失败，是整个界面掉线重连。
   *
   * 用户传一个大点的技能包属于良性操作，不该付这个代价。所以在读内容**之前**
   * 就按 `file.size` 算一遍，装不下就当场说清楚，一个字节都不发。
   *
   * 桌面端不受这条约束——它走路径（`pick_file`），与包多大无关。
   */
  it('网页回退那条上传超限时当场拒，不把整条控制面撑断', async () => {
    const user = userEvent.setup();
    const install = vi.fn();
    render(pane({ onInstallSkill: install }));
    await openInstaller(user);

    const huge = archive('huge.zip');
    // 真造一份几十 MB 只为量一个 size 太贵——判据本来就是 `size` 这一格。
    Object.defineProperty(huge, 'size', { value: maxInlineUploadBytes() + 1 });
    choose(huge);

    await waitFor(() => {
      expect(query('[data-skill-install-refused]')).not.toBeNull();
    });
    await user.click(query('[data-skill-install-go]')!);
    expect(install).not.toHaveBeenCalled();
  });

  /** 天花板之内的照常走——挡的是超限，不是"大"。 */
  it('上限之内的上传照常发出去', async () => {
    const user = userEvent.setup();
    const seen: SkillInstallRequest[] = [];
    render(
      pane({
        onInstallSkill: async (request: SkillInstallRequest) => {
          seen.push(request);
          return ['big'];
        },
      }),
    );
    await openInstaller(user);

    const big = archive('big.zip');
    Object.defineProperty(big, 'size', { value: maxInlineUploadBytes() });
    choose(big);
    await waitFor(() => {
      expect(query('[data-skill-install-preview]')).not.toBeNull();
    });
    await user.click(query('[data-skill-install-go]')!);

    await waitFor(() => {
      expect(seen).toHaveLength(1);
    });
    expect(seen[0]?.kind).toBe('archive');
  });

  it('选压缩包被取消时什么都不发生，也不退回去弹网页文件框', async () => {
    const user = userEvent.setup();
    const install = vi.fn();
    pickArchive = async () => undefined;
    render(pane({ onInstallSkill: install }));
    await openInstaller(user);

    await user.click(query('[data-skill-pick-archive]')!);
    await user.click(query('[data-skill-install-go]')!);
    expect(install).not.toHaveBeenCalled();
    expect(query('[data-skill-install-source]')).toBeNull();
  });

  it('选目录被取消时什么都不发生——不该留下一个空的待装项', async () => {
    const user = userEvent.setup();
    const install = vi.fn();
    pickDirectory = async () => undefined;
    render(pane({ onInstallSkill: install }));
    await openInstaller(user);

    await user.click(query('[data-skill-pick-folder]')!);
    await user.click(query('[data-skill-install-go]')!);
    expect(install).not.toHaveBeenCalled();
  });
});

function Pane(props: { skills?: readonly { name: string }[]; onInstallSkill?: InstallSkill }) {
  const install = props.onInstallSkill;
  const control =
    install === undefined
      ? undefined
      : {
          call: async (method: string, params: Record<string, unknown> = {}) => {
            if (method.endsWith('.list')) {
              return props.skills ?? [];
            }
            if (method.endsWith('.dormant')) {
              return { count: 0 };
            }
            if (!method.endsWith('.install') && !method.endsWith('.install-dir')) {
              throw new Error(`未声明的测试控制方法：${method}`);
            }
            const request: SkillInstallRequest = method.endsWith('.install-dir')
              ? { kind: 'path', source: String(params.source), force: params.force === true }
              : {
                  kind: 'archive',
                  fileName: String(params.name),
                  base64Bytes: String(params.bytes),
                  force: params.force === true,
                };
            return { installed: (await install(request)) ?? [] };
          },
        };
  return (
    <SkillPane
      workspaceId="w1"
      services={{
        control,
        files: {
          pickDirectory: async () => pickDirectory?.(),
          pickArchive: async () => {
            if (pickArchive === undefined) {
              return { kind: 'unsupported' };
            }
            const path = await pickArchive();
            return path === undefined ? { kind: 'cancelled' } : { kind: 'picked', path };
          },
        },
      }}
    />
  );
}
