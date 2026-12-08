import { ImageResponse } from 'next/og';
import { drillName } from '../../../copy';
import type { ReactElement } from 'react';
import { avatarSrc, loadRunOgData, ogStorageOrigin } from '../../../../server/og';
import { CARD_CACHE, ICE, IceFrame, IceWordmark, OG_SIZE, WORDMARK_CACHE } from '../../../og/ice';
import { OG_PAD } from '../../../og/frame';
import { drillColour, rankColour, splitFigure } from '../../../og/parts';
import { runOgModel, type RunOgModel } from './og';

// The share card of /run/<user>/<id>: the drill and length, the score and accuracy, the player's avatar
// (or initial) and handle, and the run's place on its board while it holds one, in the ice colours and
// next/og's built-in font. A run that is not shown (malformed ids, missing, hidden, held, a banned
// player's, on no board) gets the `aimVer` wordmark alone, never anything of the run.

export const size = OG_SIZE;
export const contentType = 'image/png';
export const alt = 'aimVer';
// Its twin twitter-image.tsx re-exports this file and repeats its route segment config: keep both in step.

// Drawn on every request the CDN passes on, kept by it as CARD_CACHE and WORDMARK_CACHE say (og/ice.tsx).
// A failed read throws: the error response is never cached, so a failure is never served as "not found".
export const dynamic = 'force-dynamic';

const AVATAR = 96;

function Avatar({ src, handle }: { src: string | null; handle: string }): ReactElement {
  if (src !== null) return <img src={src} alt="" width={AVATAR} height={AVATAR} style={{ borderRadius: AVATAR / 2 }} />;
  return (
    <div
      style={{
        width: AVATAR,
        height: AVATAR,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: AVATAR / 2,
        background: ICE.bg3,
        border: `3px solid ${ICE.line}`,
        color: ICE.hi,
        fontSize: 48,
      }}
    >
      {handle.slice(0, 1)}
    </div>
  );
}

function Card({ m, avatar }: { m: RunOgModel; avatar: string | null }): ReactElement {
  const [figure, unit] = splitFigure(m.score);
  return (
    <IceFrame>
      <div style={{ display: 'flex', color: ICE.blue, fontSize: 32, letterSpacing: -1 }}>aimVer</div>
      {m.rank !== null && (
        // In the corner, apart from the flow: the card is laid out the same with a rank or without.
        <div
          style={{
            position: 'absolute',
            top: OG_PAD,
            right: OG_PAD,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            color: rankColour(Number(m.rank.slice(1)), ICE),
          }}
        >
          <div style={{ display: 'flex', fontSize: 72, letterSpacing: -2, lineHeight: 1 }}>{m.rank}</div>
          {m.top !== null && <div style={{ display: 'flex', fontSize: 32, marginTop: 10 }}>{m.top}</div>}
        </div>
      )}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', fontSize: 52 }}>
          <span style={{ color: drillColour(m.drill, ICE) }}>{drillName(m.drill)}</span>
          <span style={{ color: ICE.dim, marginLeft: 20 }}>{m.length}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', marginTop: 6 }}>
          <span style={{ color: ICE.hi, fontSize: 168, letterSpacing: -6, lineHeight: 1 }}>{figure}</span>
          {unit !== '' && <span style={{ color: ICE.dim, fontSize: 48, marginLeft: unit === '%' ? 4 : 16 }}>{unit}</span>}
          {m.accuracy !== null && (
            <div style={{ display: 'flex', alignItems: 'baseline', marginLeft: 56 }}>
              <span style={{ color: ICE.hi, fontSize: 64 }}>{m.accuracy}</span>
              <span style={{ color: ICE.dim, fontSize: 32, marginLeft: 12 }}>accuracy</span>
            </div>
          )}
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <Avatar src={avatar} handle={m.handle} />
        <div style={{ display: 'flex', color: ICE.hi, fontSize: 52, letterSpacing: -1, marginLeft: 24 }}>{m.handle}</div>
      </div>
    </IceFrame>
  );
}

/**
 * The PNG drawn whole before anything is sent: an ImageResponse draws as it streams, so a picture the
 * renderer cannot decode (a corrupt avatar) would break an answer already begun with a 200.
 */
function drawn(card: ReactElement): Promise<ArrayBuffer> {
  return new ImageResponse(card, OG_SIZE).arrayBuffer();
}

export default async function Image({ params }: { params: Promise<{ user: string; id: string }> }): Promise<Response> {
  const { user, id } = await params;
  // A failed read throws and is left to propagate (an uncached error response).
  const data = await loadRunOgData(user, id);
  if (data === null) return new ImageResponse(<IceWordmark />, { ...OG_SIZE, headers: { 'cache-control': WORDMARK_CACHE } });
  const m = runOgModel(data);
  // Only this project's own storage avatar is fetched (or the fake's data: URL taken), never another URL.
  const avatar = await avatarSrc(data.avatarUrl, ogStorageOrigin());
  // An avatar that will not draw: the card again with the initial.
  const png = await drawn(<Card m={m} avatar={avatar} />).catch((e: unknown) => {
    if (avatar === null) throw e;
    return drawn(<Card m={m} avatar={null} />);
  });
  return new Response(png, { headers: { 'content-type': contentType, 'cache-control': CARD_CACHE } });
}
