// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ listPlaylists: vi.fn(), listRuns: vi.fn() }));
vi.mock('../../store', () => store);
vi.mock('../../sync/hooks', () => ({ onLocal: () => () => undefined }));

import { useRoutineReads, type RoutineReads } from './useRoutineReads';

// The routine cards' reads: a failed read still gives the page empty reads, so the cards render.
describe('useRoutineReads', () => {
  let latest: RoutineReads | null;
  let root: Root;
  function Probe() {
    latest = useRoutineReads();
    return null;
  }
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    latest = null;
    root = createRoot(document.createElement('div'));
  });
  afterEach(() => act(() => root.unmount()));

  it('gives the reads once read', async () => {
    store.listPlaylists.mockResolvedValue([]);
    store.listRuns.mockResolvedValue([]);
    await act(async () => root.render(createElement(Probe)));
    expect(latest).toMatchObject({ playlists: [], runs: [] });
  });

  it('gives empty reads when a read fails', async () => {
    store.listPlaylists.mockRejectedValue(new Error('no'));
    store.listRuns.mockResolvedValue([]);
    await act(async () => root.render(createElement(Probe)));
    expect(latest).toMatchObject({ playlists: [], runs: [] });
    expect(typeof latest?.at).toBe('number');
  });
});
