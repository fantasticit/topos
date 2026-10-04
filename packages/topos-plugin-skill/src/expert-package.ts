import { isSafePathSegment } from '@topos/core';

export const SKILL_EXPERT_EXTENSION_KEY = '@topos/plugin-skill';

interface ExpertPackageSkillInput {
  readonly source: string;
  readonly extensions: Readonly<Record<string, unknown>>;
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu;

function isPortableDirectorySegment(segment: string): boolean {
  return (
    isSafePathSegment(segment) &&
    !/[<>:"|?*]/u.test(segment) &&
    !/[. ]$/u.test(segment) &&
    !WINDOWS_RESERVED_NAME.test(segment)
  );
}

function normalizeDirectory(value: string, source: string): string {
  const segments = value.split('/');
  if (
    value.startsWith('/') ||
    /^[A-Za-z]:/u.test(value) ||
    segments.length === 0 ||
    segments.some(
      (segment) => segment === '' || segment === '.' || !isPortableDirectorySegment(segment),
    )
  ) {
    throw new Error(
      `专家包清单 ${source} 的技能目录不是包根下的相对路径：${JSON.stringify(value)}；` +
        '不得使用绝对路径、空段、. 或 .. 段，也不得含 Windows 非法字符、结尾点/空格或设备保留名',
    );
  }
  return segments.join('/');
}

export function skillNameOf(dir: string): string {
  return dir.slice(dir.lastIndexOf('/') + 1);
}

export function expertSkillDirsOf(input: ExpertPackageSkillInput): readonly string[] {
  const declaredExtension = input.extensions[SKILL_EXPERT_EXTENSION_KEY];
  if (declaredExtension === undefined) {
    return Object.freeze([]);
  }
  const extension = recordOf(declaredExtension);
  if (extension === undefined) {
    throw new Error(
      `专家包清单 ${input.source} 的 ${SKILL_EXPERT_EXTENSION_KEY} 命名空间必须是对象。`,
    );
  }
  const declared = extension.directories;
  if (!Array.isArray(declared) || declared.some((value) => typeof value !== 'string')) {
    throw new Error(`专家包清单 ${input.source} 的技能目录声明必须是相对路径数组。`);
  }
  const directories = (declared as string[]).map((value) =>
    normalizeDirectory(value, input.source),
  );
  const names = directories.map(skillNameOf);
  const duplicated = names.filter((name, index) => names.indexOf(name) !== index);
  if (duplicated.length > 0) {
    throw new Error(
      `专家包清单 ${input.source} 里有同名的技能目录：${[...new Set(duplicated)].join(' / ')}。`,
    );
  }
  return Object.freeze(directories);
}

function legacyDirectory(value: string, source: string): string {
  const withoutPrefix = value.startsWith('./') ? value.slice(2) : value;
  const withoutTrailing = withoutPrefix.endsWith('/') ? withoutPrefix.slice(0, -1) : withoutPrefix;
  return normalizeDirectory(withoutTrailing, source);
}

/** 把 1.x 顶层 `skills` 搬进本插件命名空间，交给 core 闭集解析。 */
export function migrateLegacyExpertSkills(source: string, text: string): string {
  const parsed = JSON.parse(text) as unknown;
  const manifest = recordOf(parsed);
  if (manifest === undefined || manifest.skills === undefined) {
    return text;
  }
  if (
    !Array.isArray(manifest.skills) ||
    manifest.skills.some((value) => typeof value !== 'string')
  ) {
    throw new Error(`专家包清单 ${source} 的旧技能目录声明必须是相对路径数组。`);
  }
  const extensions = manifest.extensions === undefined ? {} : recordOf(manifest.extensions);
  if (extensions === undefined) {
    throw new Error(`专家包清单 ${source} 的 extensions 必须是对象。`);
  }
  if (extensions[SKILL_EXPERT_EXTENSION_KEY] !== undefined) {
    throw new Error(`专家包清单 ${source} 同时声明了新旧两种技能目录，无法确定所有权。`);
  }
  const rest = { ...manifest };
  delete rest.skills;
  return JSON.stringify({
    ...rest,
    extensions: {
      ...extensions,
      [SKILL_EXPERT_EXTENSION_KEY]: {
        directories: (manifest.skills as string[]).map((value) => legacyDirectory(value, source)),
      },
    },
  });
}

/** 静态兼容入口只导出迁移函数，不激活任何技能行为。 */
export const migrate = migrateLegacyExpertSkills;
