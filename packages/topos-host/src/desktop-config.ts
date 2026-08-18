/**
 * 桌面宿主**自己的**配置：`<数据根>/desktop/config.json`。
 *
 * ## 为什么与命令行分开
 *
 * 数据根共用没有争议——同一台机器一份数据。但"这个客户端以谁的身份打开"
 * 是它自己的事：让它跟着命令行向导写的引导文件走，等于 app 的行为被另一个
 * 宿主的配置决定，而那是两个独立的工作台。
 *
 * 与 `cli/config.json` 摆在对称的位置（各自一个命名空间），谁也不读谁的。
 *
 * ## 为什么是 `fs` 直读而不是 `DocStore`
 *
 * 它在**开任何东西之前**就要读到：用户名决定工作区上下文落在哪个用户目录下，
 * 而 `DocStore` 是那之后才装配的。这与引导文件同一条理由。
 */
import fs from 'node:fs';
import path from 'node:path';

export const DESKTOP_CONFIG_DIRNAME = 'desktop';
export const DESKTOP_CONFIG_FILENAME = 'config.json';

/** 只给属主读写，与其余落在数据根里的东西同一档。 */
const OWNER_ONLY = 0o600;

export interface DesktopAppearance {
  readonly scheme?: 'light' | 'dark' | undefined;
  readonly font?: string | undefined;
  readonly typeSize?: number | undefined;
  readonly skinId?: string | undefined;
}

export interface DesktopConfig {
  /** 用户目录名。缺省即内置默认。 */
  readonly user?: string | undefined;
  /**
   * **用户希望被怎么称呼**。与 `user` 是两件事：那个是数据落在哪个目录下的作用域名，
   * 改它等于换一个人；这个只是称呼，改它谁的数据都不动。
   *
   * 它同时是"引导走没走完"的判据之一（`Onboarding`），并由 `user-prompt.ts` 写成
   * 一节提示词——只存在配置里的话，那一步就是白问的。
   */
  readonly displayName?: string | undefined;
  /** 上次选中的工作区。**app 自己的状态**，不读命令行的 `cli/selection.json`。 */
  readonly workspaceId?: string | undefined;
  readonly appearance?: DesktopAppearance | undefined;
}

export function desktopConfigFile(home: string): string {
  return path.join(home, DESKTOP_CONFIG_DIRNAME, DESKTOP_CONFIG_FILENAME);
}

function nonBlank(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/**
 * 读配置。**读不到、坏了一律当作没配**——一个打不开的客户端没法用来修好
 * 它自己的配置。
 */
export function readDesktopConfig(home: string): DesktopConfig {
  let raw: string;
  try {
    raw = fs.readFileSync(desktopConfigFile(home), 'utf8');
  } catch {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as {
      user?: unknown;
      displayName?: unknown;
      workspaceId?: unknown;
      appearance?: unknown;
    };
    const appearance = appearanceOf(parsed.appearance);
    return {
      ...(nonBlank(parsed.user) === undefined ? {} : { user: nonBlank(parsed.user) }),
      ...(nonBlank(parsed.displayName) === undefined
        ? {}
        : { displayName: nonBlank(parsed.displayName) }),
      ...(nonBlank(parsed.workspaceId) === undefined
        ? {}
        : { workspaceId: nonBlank(parsed.workspaceId) }),
      ...(appearance === undefined ? {} : { appearance }),
    };
  } catch {
    return {};
  }
}

/**
 * 写配置。**合并而不是覆盖**：只记一次工作区选择的调用不该把用户名抹掉——
 * 那会让下次启动悄悄换一个用户目录。
 */
function appearanceOf(value: unknown): DesktopAppearance | undefined {
  if (value === null || typeof value !== 'object') {
    return undefined;
  }
  const input = value as Record<string, unknown>;
  const scheme = input.scheme === 'light' || input.scheme === 'dark' ? input.scheme : undefined;
  const typeSize =
    typeof input.typeSize === 'number' && Number.isFinite(input.typeSize)
      ? input.typeSize
      : undefined;
  const appearance: DesktopAppearance = {
    ...(scheme === undefined ? {} : { scheme }),
    ...(nonBlank(input.font) === undefined ? {} : { font: nonBlank(input.font) }),
    ...(typeSize === undefined ? {} : { typeSize }),
    ...(nonBlank(input.skinId) === undefined ? {} : { skinId: nonBlank(input.skinId) }),
  };
  return Object.keys(appearance).length === 0 ? undefined : appearance;
}

/**
 * 称呼这一项怎么并。**空白视同清空**，而"没传"是不动它——两者不能混：
 * 前者是用户把名字删了，后者是这次调用根本不关心称呼（比如只记一次工作区选择）。
 */
function displayNamePatch(value: string | undefined): { displayName?: string | undefined } {
  if (value === undefined) {
    return {};
  }
  return { displayName: nonBlank(value) };
}

export function writeDesktopConfig(home: string, patch: DesktopConfig): void {
  const file = desktopConfigFile(home);
  const current = readDesktopConfig(home);
  const merged: DesktopConfig = {
    ...current,
    ...patch,
    // 全是空格的称呼当作"没填"：写进去之后模型会收到一节空称呼的提示词。
    ...displayNamePatch(patch.displayName),
    appearance:
      patch.appearance === undefined
        ? current.appearance
        : { ...current.appearance, ...patch.appearance },
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(merged, null, 2)}\n`, {
    encoding: 'utf8',
    mode: OWNER_ONLY,
  });
  // 文件已存在时 `mode` 不生效（`writeFile` 只在创建时用它），补一次。
  fs.chmodSync(file, OWNER_ONLY);
}
