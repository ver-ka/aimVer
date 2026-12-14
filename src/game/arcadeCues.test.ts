import { describe, expect, it } from 'vitest';
import type { ArcadeCue } from '../audio/arcadeSynth';
import type { RunSound } from '../audio/sfx';
import type { ArcadeCounts, QueuedAttack } from '../sim/arcade/layer';
import { createArcadeCues } from './arcadeCues';

/** A layer as the cues read it: counts, queue, over and stopped, changed in place between frames. */
function fakeLayer() {
  const counts: ArcadeCounts = { sends: 0, blocks: 0, lands: 0, shrugs: 0, absorbs: 0, golds: 0, breaks: 0, tierUps: 0 };
  const queue: QueuedAttack[] = [];
  return { counts, queue, over: false, stopped: false };
}

const queued = (seq: number): QueuedAttack => ({ from: 1, seq, kind: 'tiny', level: 1, sentMs: 0, landAt: 3000 });

function sound() {
  const heard: ArcadeCue[] = [];
  const sfx: RunSound = { fire() {}, cue: (name) => heard.push(name) };
  return { heard, sfx };
}

describe('createArcadeCues', () => {
  it('arcadeCues fires send once when counts.sends grows by one', () => {
    const a = fakeLayer();
    const { heard, sfx } = sound();
    const cues = createArcadeCues();
    cues.see(a, sfx);
    a.counts.sends++;
    cues.see(a, sfx);
    expect(heard).toEqual(['send']);
    cues.see(a, sfx); // nothing new
    expect(heard).toEqual(['send']);
  });

  it('incoming when the queue grows, nothing when it shrinks', () => {
    const a = fakeLayer();
    const { heard, sfx } = sound();
    const cues = createArcadeCues();
    cues.see(a, sfx);
    a.queue.push(queued(1));
    cues.see(a, sfx);
    expect(heard).toEqual(['incoming']);
    a.queue.length = 0;
    cues.see(a, sfx);
    expect(heard).toEqual(['incoming']);
    a.queue.push(queued(2));
    cues.see(a, sfx);
    expect(heard).toEqual(['incoming', 'incoming']);
  });

  it('ko on over, once', () => {
    const a = fakeLayer();
    const { heard, sfx } = sound();
    const cues = createArcadeCues();
    cues.see(a, sfx);
    a.over = true;
    cues.see(a, sfx);
    cues.see(a, sfx);
    expect(heard).toEqual(['ko']);
  });

  it('win when stopped, once', () => {
    const a = fakeLayer();
    const { heard, sfx } = sound();
    const cues = createArcadeCues();
    cues.see(a, sfx);
    a.stopped = true;
    cues.see(a, sfx);
    cues.see(a, sfx);
    expect(heard).toEqual(['win']);
  });

  it('maps each count to its cue, at most one per kind per frame; shrugs and absorbs have none', () => {
    const a = fakeLayer();
    const { heard, sfx } = sound();
    const cues = createArcadeCues();
    cues.see(a, sfx);
    a.counts.sends += 2; // a double: still one send cue
    a.counts.blocks++;
    a.queue.push(queued(1), queued(2));
    a.counts.lands += 3;
    a.counts.golds++;
    a.counts.tierUps += 2;
    a.counts.breaks++;
    a.counts.shrugs++;
    a.counts.absorbs++;
    cues.see(a, sfx);
    expect(heard).toEqual(['send', 'block', 'incoming', 'land', 'gold', 'tier', 'break']);
    heard.length = 0;
    a.counts.shrugs += 5;
    a.counts.absorbs += 5;
    cues.see(a, sfx);
    expect(heard).toEqual([]);
  });

  it('the first see only records a baseline', () => {
    const a = fakeLayer();
    a.counts.sends = 3;
    a.counts.lands = 2;
    a.queue.push(queued(1));
    a.over = true;
    const { heard, sfx } = sound();
    const cues = createArcadeCues();
    cues.see(a, sfx);
    expect(heard).toEqual([]);
    a.counts.sends++;
    cues.see(a, sfx);
    expect(heard).toEqual(['send']);
  });

  it('a see without sound keeps the baseline moving, and a sound without cues is fine', () => {
    const a = fakeLayer();
    const { heard, sfx } = sound();
    const cues = createArcadeCues();
    cues.see(a, sfx);
    a.counts.sends++;
    cues.see(a, null); // the sound still loading: this send is not played later
    cues.see(a, sfx);
    expect(heard).toEqual([]);
    a.counts.golds++;
    expect(() => cues.see(a, { fire() {} })).not.toThrow();
    cues.see(a, sfx);
    expect(heard).toEqual([]);
  });
});
