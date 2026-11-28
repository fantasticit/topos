export const TRAJECTORY_SURFACE = Object.freeze({
  id: 'trajectory',
  title: '运行记录',
  icon: 'pulse',
  slot: 'conversation-overlay' as const,
  layout: 'panel' as const,
  lifecycle: 'runtime' as const,
});
export { filterTrajectory } from './model/trajectory-search.js';
export { trajectoryOf } from './model/trajectory-model.js';
export type {
  TrajectoryLane,
  TrajectoryModel,
  TrajectoryRecord,
  TrajectoryRun,
  TrajectoryStatus,
} from './model/trajectory-model.js';
