// Overall status of a day, derived from the two platform statuses. Never taken from the client.
export function computeOverall(linkedinStatus, githubStatus) {
  const s = [linkedinStatus, githubStatus];
  const published = s.filter((x) => x === 'published').length;
  if (published === 2) return 'published';
  if (published === 1) return 'partial';
  if (s.some((x) => x === 'failed')) return 'failed';
  return 'pending';
}

// A platform in one of these states must not have its content changed or replaced.
export const LOCKED_STATUSES = ['publishing', 'published', 'uncertain'];
