const definitelyNotStartedLeaseFailures = new WeakSet<object>();

export function markDefinitelyNotStartedLeaseFailure(error: unknown): void {
  if (typeof error === 'object' && error !== null) {
    definitelyNotStartedLeaseFailures.add(error);
  }
}

export function isDefinitelyNotStartedLeaseFailure(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && definitelyNotStartedLeaseFailures.has(error)
  );
}
