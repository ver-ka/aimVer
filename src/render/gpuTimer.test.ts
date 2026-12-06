import { describe, expect, it } from 'vitest';
import { createGpuTimer, GPU_AWAKE_MS, GPU_QUERIES } from './gpuTimer';

const EXT = { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb };

/** A gl that records query calls; a query's result is served once `finish` is called for it. */
function fakeGl(withExt = true) {
  let nextId = 0;
  const gl = {
    QUERY_RESULT: 0x8866,
    QUERY_RESULT_AVAILABLE: 0x8867,
    begun: 0,
    ended: 0,
    created: [] as { id: number; ns: number; ready: boolean; deleted: boolean }[],
    disjoint: false,
    getExtension: (name: string) => (withExt && name === 'EXT_disjoint_timer_query_webgl2' ? EXT : null),
    createQuery() {
      const q = { id: nextId++, ns: 0, ready: false, deleted: false };
      gl.created.push(q);
      return q;
    },
    deleteQuery(q: { deleted: boolean }) {
      q.deleted = true;
    },
    beginQuery() {
      gl.begun++;
    },
    endQuery() {
      gl.ended++;
    },
    getQueryParameter(q: { ns: number; ready: boolean }, p: number) {
      return p === gl.QUERY_RESULT_AVAILABLE ? q.ready : q.ns;
    },
    getParameter: (p: number) => (p === EXT.GPU_DISJOINT_EXT ? gl.disjoint : null),
  };
  return gl;
}
const asGl = (g: ReturnType<typeof fakeGl>) => g as unknown as WebGL2RenderingContext;

describe('createGpuTimer', () => {
  it('is null without the extension', () => {
    expect(createGpuTimer(asGl(fakeGl(false)))).toBeNull();
  });

  it('times nothing until read, then frames for GPU_AWAKE_MS', () => {
    const gl = fakeGl();
    const t = createGpuTimer(asGl(gl))!;
    t.begin(0);
    t.end();
    expect(gl.begun).toBe(0);
    expect(gl.created).toHaveLength(0);
    expect(t.read(100)).toBeNull();
    t.begin(110);
    t.end();
    expect(gl.begun).toBe(1);
    t.begin(100 + GPU_AWAKE_MS + 1);
    t.end();
    expect(gl.begun).toBe(1);
  });

  it('answers the mean of available results in ms and drops a disjoint frame', () => {
    const gl = fakeGl();
    const t = createGpuTimer(asGl(gl))!;
    t.read(0);
    for (let i = 0; i < 2; i++) {
      t.begin(10);
      t.end();
    }
    gl.created[0].ns = 2_000_000;
    gl.created[0].ready = true;
    gl.created[1].ns = 4_000_000;
    gl.created[1].ready = true;
    expect(t.read(20)).toBe(3);
    expect(t.read(30)).toBeNull();

    t.begin(40);
    t.end();
    const q = gl.created.find((c) => !c.ready)!;
    q.ns = 9_000_000;
    q.ready = true;
    gl.disjoint = true;
    expect(t.read(50)).toBeNull();
    gl.disjoint = false;
    t.begin(60);
    t.end();
    const q2 = gl.created.find((c) => !c.ready)!;
    q2.ns = 1_000_000;
    q2.ready = true;
    expect(t.read(70)).toBe(1);
  });

  it('never holds more than GPU_QUERIES queries; a frame with none free is not timed', () => {
    const gl = fakeGl();
    const t = createGpuTimer(asGl(gl))!;
    t.read(0);
    for (let i = 0; i < GPU_QUERIES + 3; i++) {
      t.begin(10 + i);
      t.end();
    }
    expect(gl.begun).toBe(GPU_QUERIES);
    expect(gl.created).toHaveLength(GPU_QUERIES);
  });

  it('dispose deletes its queries', () => {
    const gl = fakeGl();
    const t = createGpuTimer(asGl(gl))!;
    t.read(0);
    for (let i = 0; i < 3; i++) {
      t.begin(10 + i);
      t.end();
    }
    t.dispose();
    expect(gl.created).toHaveLength(3);
    expect(gl.created.every((q) => q.deleted)).toBe(true);
  });
});
