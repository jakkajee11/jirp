// In-memory sliding-window rate limiter.
// For multi-instance deployments, replace with Redis (HAP-28).
const WINDOW_MS = 60_000;
const MAX_WRITES = 30;

const store = new Map<string, number[]>();

// Prune stale buckets every minute to prevent unbounded memory growth.
if (typeof setInterval !== "undefined") {
  setInterval(
    () => {
      const cutoff = Date.now() - WINDOW_MS;
      for (const [key, timestamps] of store) {
        const pruned = timestamps.filter((t) => t > cutoff);
        if (pruned.length === 0) {
          store.delete(key);
        } else {
          store.set(key, pruned);
        }
      }
    },
    WINDOW_MS,
  );
}

export function checkWriteRateLimit(userId: string): boolean {
  const now = Date.now();
  const cutoff = now - WINDOW_MS;
  const timestamps = (store.get(userId) ?? []).filter((t) => t > cutoff);

  if (timestamps.length >= MAX_WRITES) return false;

  timestamps.push(now);
  store.set(userId, timestamps);
  return true;
}
