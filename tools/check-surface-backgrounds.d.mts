export interface SurfaceBackgroundFinding {
  selector: string;
  value: string;
}
export function opaqueCardBackgrounds(css: string): SurfaceBackgroundFinding[];
export function unmanagedSurfaceBorders(css: string): SurfaceBackgroundFinding[];
export function scanSurfaceBackgrounds(
  root?: string,
): Promise<{ files: number; findings: (SurfaceBackgroundFinding & { file: string })[] }>;
