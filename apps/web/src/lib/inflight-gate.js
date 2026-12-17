/**
 * How many requests one caller may have in flight at once.
 *
 * The hourly meter counts requests; it says nothing about how many are open at
 * the same moment. On 2026-12-17 one client rendered pages that each asked for
 * fifteen radius reads in parallel, gave up on them after a few seconds and
 * asked again for the next page. Every abandoned read kept running, dozens at
 * a time, and no other caller got an answer. A caller over the cap is refused
 * at once with a 429, which costs nothing, instead of joining the pile.
 */
export function createInflightGate(max) {
  const open = new Map();
  return {
    /** Take a slot for `bucket`. Returns a release function, or null when the caller is at the cap. */
    enter(bucket) {
      if (!(max > 0)) return () => {};
      const n = open.get(bucket) ?? 0;
      if (n >= max) return null;
      open.set(bucket, n + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const left = (open.get(bucket) ?? 1) - 1;
        if (left > 0) open.set(bucket, left);
        else open.delete(bucket);
      };
    },
    /** Requests open for `bucket` right now. */
    count: (bucket) => open.get(bucket) ?? 0,
  };
}
