import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { ConvertClient } from './ConvertClient';
import { CONVERT_DEFAULT, CONVERT_TITLE, convertDescription, inputFromQuery, queryOf, type Query } from './logic';

// The public sens converter. The linked inputs are read here, so the server paints the linked conversion
// and the share tags carry it; with no link, the client starts from the player's own setup. The route
// reads the query, so it is rendered on request.

export async function generateMetadata({ searchParams }: { searchParams: Promise<Query> }): Promise<Metadata> {
  const parsed = inputFromQuery(await searchParams);
  const description = convertDescription();
  const image = { url: `/convert/image${parsed ? `?${queryOf(parsed)}` : ''}`, width: 1200, height: 630 };
  return {
    title: CONVERT_TITLE,
    description,
    alternates: { canonical: '/convert' },
    openGraph: { title: CONVERT_TITLE, description, images: [image] },
    twitter: { card: 'summary_large_image', title: CONVERT_TITLE, description, images: [image] },
  };
}

export default async function ConvertPage({ searchParams }: { searchParams: Promise<Query> }): Promise<ReactElement> {
  const parsed = inputFromQuery(await searchParams);
  return (
    <main className="page cv" data-testid="convert">
      <h1>Sens converter</h1>
      <ConvertClient initial={parsed ?? CONVERT_DEFAULT} fromLink={parsed !== null} />
    </main>
  );
}
