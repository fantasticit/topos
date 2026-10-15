import type { Plugin, UserConfig } from 'vite';

export interface EmbeddedSurfaceBuildConfig {
  readonly define: Readonly<Record<string, string>>;
  readonly build: NonNullable<UserConfig['build']>;
  readonly plugins: readonly Plugin[];
}

export function embeddedSurfaceBuild(
  packageRoot: string,
  entry: string,
): EmbeddedSurfaceBuildConfig;
