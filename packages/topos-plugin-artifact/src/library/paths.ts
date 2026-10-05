import path from 'node:path';

/** Artifact owner 的工作区级索引目录；平台只提供工作区目录，不解释本命名空间。 */
export const ARTIFACT_LIBRARY_DIRNAME = 'library';

export function artifactLibraryDirOf(workspaceDir: string): string {
  return path.join(workspaceDir, ARTIFACT_LIBRARY_DIRNAME);
}
