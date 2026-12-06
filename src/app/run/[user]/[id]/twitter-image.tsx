// The same card as opengraph-image.tsx, for X/Twitter. Twin of that file: it re-exports the image and
// its metadata, and repeats its route segment config, which must be a literal in each file (it is read
// statically, not followed through a re-export). Change both together.
export { alt, contentType, default, size } from './opengraph-image';

export const dynamic = 'force-dynamic';
