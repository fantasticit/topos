import type { DuplexProcess, ProcessLaunch, ProcessSupervisor } from '@/ports.js';

export function fakeProcess(
  interact: (launch: ProcessLaunch, input: string, exit: (code: number) => void) => void,
  code = 0,
): ProcessSupervisor & { launches: ProcessLaunch[]; inputs: string[]; stops: number } {
  const state = {
    launches: [] as ProcessLaunch[],
    inputs: [] as string[],
    stops: 0,
    async launch(options: ProcessLaunch): Promise<DuplexProcess> {
      state.launches.push(options);
      let resolve!: (result: { code: number }) => void;
      const exited = new Promise<{ code: number }>((done) => {
        resolve = done;
      });
      return {
        exited,
        async write(input) {
          state.inputs.push(input);
          interact(options, input, (exitCode) => resolve({ code: exitCode }));
        },
        end() {
          resolve({ code });
        },
        async stop() {
          state.stops++;
          resolve({ code });
        },
      };
    },
    async dispose() {},
  };
  return state;
}

export function output(launch: ProcessLaunch, value: unknown): void {
  launch.stdout(new TextEncoder().encode(`${JSON.stringify(value)}\n`));
}
