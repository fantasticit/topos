export const TRAJECTORY_PLUGIN_ID = '@topos/plugin-trajectory';
export const TRAJECTORY_CAPABILITY_ID = 'trajectory';
export { filterTrajectory } from './model/trajectory-search.js';
export { trajectoryOf } from './model/trajectory-model.js';
export type {
  TrajectoryLane,
  TrajectoryModel,
  TrajectoryRecord,
  TrajectoryRun,
  TrajectoryStatus,
} from './model/trajectory-model.js';
