interface PreviewLanguage {
  readonly id: string;
  readonly extensions?: readonly string[] | undefined;
  readonly filenames?: readonly string[] | undefined;
}

/** 从 Monaco 已注册语言中找文件名，未知类型明确降级为纯文本。 */
export function languageForPreview(name: string, languages: readonly PreviewLanguage[]): string {
  const leaf = name.replaceAll('\\', '/').split('/').at(-1)?.toLowerCase() ?? '';
  const exact = languages.find((language) =>
    language.filenames?.some((filename) => filename.toLowerCase() === leaf),
  );
  if (exact) {
    return exact.id;
  }
  const extension = languages
    .flatMap((language) =>
      (language.extensions ?? []).map((suffix) => ({
        id: language.id,
        suffix: suffix.toLowerCase(),
      })),
    )
    .filter(({ suffix }) => leaf.endsWith(suffix))
    .sort((left, right) => right.suffix.length - left.suffix.length)[0];
  return extension?.id ?? 'plaintext';
}
