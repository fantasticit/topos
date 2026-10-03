import type { ToposHost } from './host.js';
import { wireToolGates } from './tool-gate.js';

export function wireHostServices(host: ToposHost): void {
  wireToolGates(host);
}
