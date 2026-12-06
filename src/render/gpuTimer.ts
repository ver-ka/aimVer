/** At most this many timer queries exist at once. */
export const GPU_QUERIES = 4;
/** Timing runs this long after each read, ms. */
export const GPU_AWAKE_MS = 1000;

export interface GpuTimer {
  /** Starts a query if timing is awake and one is free. */
  begin(now: number): void;
  end(): void;
  /** Mean ms of the results since the last read; null if none. Keeps timing awake. */
  read(now: number): number | null;
  dispose(): void;
}

const NS_PER_MS = 1e6;

/**
 * GPU time of the frames between `begin` and `end`, through `EXT_disjoint_timer_query_webgl2`. Null
 * without the extension. It times nothing until the first `read` and stops `GPU_AWAKE_MS` after the
 * last one, so it costs nothing while the debug overlay is closed. Allocation-free once its queries
 * exist (they are made on first use).
 */
export function createGpuTimer(gl: WebGL2RenderingContext): GpuTimer | null {
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as {
    TIME_ELAPSED_EXT: number;
    GPU_DISJOINT_EXT: number;
  } | null;
  if (!ext) return null;

  const made: WebGLQuery[] = [];
  /** Queries in flight, oldest first, as a ring. */
  const pending: (WebGLQuery | null)[] = new Array(GPU_QUERIES).fill(null);
  let head = 0;
  let count = 0;
  let active: WebGLQuery | null = null;
  let awakeUntil = -Infinity;
  let sumMs = 0;
  let samples = 0;

  /** Takes every finished query off the front of the ring; a disjoint drops them unread. */
  function collect(): void {
    while (count > 0) {
      const q = pending[head]!;
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) return;
      if (!gl.getParameter(ext!.GPU_DISJOINT_EXT)) {
        sumMs += (gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / NS_PER_MS;
        samples++;
      }
      pending[head] = null;
      head = (head + 1) % GPU_QUERIES;
      count--;
    }
  }

  return {
    begin(now) {
      if (active || now >= awakeUntil) return;
      if (count === GPU_QUERIES) collect();
      if (count === GPU_QUERIES) return;
      // A query not in flight: the pool's first one that is not in the ring, made on demand.
      let q: WebGLQuery | undefined;
      if (made.length < GPU_QUERIES) {
        q = gl.createQuery();
        made.push(q);
      } else {
        for (let i = 0; i < made.length; i++) {
          let busy = false;
          for (let j = 0; j < GPU_QUERIES; j++) if (pending[j] === made[i]) busy = true;
          if (!busy) {
            q = made[i];
            break;
          }
        }
      }
      if (!q) return;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      active = q;
    },
    end() {
      if (!active) return;
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      pending[(head + count) % GPU_QUERIES] = active;
      count++;
      active = null;
    },
    read(now) {
      collect();
      awakeUntil = now + GPU_AWAKE_MS;
      if (samples === 0) return null;
      const mean = sumMs / samples;
      sumMs = 0;
      samples = 0;
      return mean;
    },
    dispose() {
      if (active) gl.endQuery(ext.TIME_ELAPSED_EXT);
      for (const q of made) gl.deleteQuery(q);
      made.length = 0;
      pending.fill(null);
      head = count = 0;
      active = null;
    },
  };
}
