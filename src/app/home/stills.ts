import type { StaticImageData } from 'next/image';
import type { StillName } from '../dev/still/scene';
import clusters from './stills/clusters.webp';
import custom from './stills/custom.webp';
import finder from './stills/finder.webp';
import flicks from './stills/flicks.webp';
import gridshot from './stills/gridshot.webp';
import precision from './stills/precision.webp';
import tracking from './stills/tracking.webp';

/**
 * The home cards' stills, drawn by the arena and written by scripts/stills.mts (npm run stills).
 * Imported statically, so Next serves them under /_next/static/media/ with hashed names and
 * immutable caching.
 */
export const STILLS: Readonly<Record<StillName, StaticImageData>> = { gridshot, flicks, precision, tracking, clusters, finder, custom };
