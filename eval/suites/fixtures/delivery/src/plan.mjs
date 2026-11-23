export function planDeliveries(jobs, completed) {
  return { order: jobs.filter((job) => !completed.includes(job.id)).map((job) => job.id) };
}
