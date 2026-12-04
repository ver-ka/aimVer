// The same card as opengraph-image.tsx, for X/Twitter.
export { alt, contentType, default, generateStaticParams, size } from './opengraph-image';

// Route segment config must be a literal in the file itself: it is read statically, not followed through a re-export.
export const revalidate = 600;
