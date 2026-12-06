import { ImageResponse } from 'next/og';
import type { ReactElement } from 'react';
import { ICE, IceFrame, OG_SIZE } from '../../og/ice';
import { convertImageModel, inputFromQuery, type ConvertImageModel, type Query } from '../logic';

// The share image of /convert: the linked setup, its cm/360 and the other games' sens, in the ice colours
// and next/og's built-in font. A provisional yaw is labelled on the image as on the page. With no usable
// link, the wordmark and the page's name. Drawn on request; the CDN keeps it a day.

export const runtime = 'nodejs';

export const CONVERT_IMAGE_CACHE = 'public, max-age=0, s-maxage=86400';

const GAP = 16;
const CELL_W = (OG_SIZE.width - 2 * 64 - 4 * GAP) / 5;

function Plain(): ReactElement {
  return (
    <IceFrame>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ display: 'flex', color: ICE.blue, fontSize: 160, letterSpacing: -6 }}>aimVer</div>
        <div style={{ display: 'flex', color: ICE.dim, fontSize: 56, marginTop: 8 }}>sens converter</div>
      </div>
    </IceFrame>
  );
}

function Provisional({ size }: { size: number }): ReactElement {
  return <span style={{ display: 'flex', color: ICE.dim, fontSize: size }}>provisional</span>;
}

function Card({ m }: { m: ConvertImageModel }): ReactElement {
  return (
    <IceFrame>
      <div style={{ display: 'flex', color: ICE.blue, fontSize: 32, letterSpacing: -1 }}>aimVer</div>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', paddingBottom: 20 }}>
        <div style={{ display: 'flex', color: ICE.hi, fontSize: 52, letterSpacing: -1 }}>{m.game}</div>
        <div style={{ display: 'flex', alignItems: 'baseline', marginTop: 6, fontSize: 36 }}>
          <span style={{ color: ICE.hi }}>{m.sens}</span>
          {m.unit !== '' && <span style={{ color: ICE.hi }}>{m.unit}</span>}
          <span style={{ color: ICE.dim, marginLeft: 12, fontSize: 28 }}>sens</span>
          <span style={{ color: ICE.hi, marginLeft: 40 }}>{m.dpi}</span>
          <span style={{ color: ICE.dim, marginLeft: 12, fontSize: 28 }}>dpi</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', marginTop: 14 }}>
          <span style={{ color: ICE.hi, fontSize: 128, letterSpacing: -4, lineHeight: 1 }}>{m.cm360}</span>
          <span style={{ color: ICE.dim, fontSize: 44, marginLeft: 20 }}>cm/360</span>
          {m.cm360Provisional && (
            <span style={{ display: 'flex', marginLeft: 28 }}>
              <Provisional size={30} />
            </span>
          )}
        </div>
      </div>
      <div style={{ display: 'flex' }}>
        {m.others.map((o, i) => (
          <div
            key={o.name}
            style={{ width: CELL_W, display: 'flex', flexDirection: 'column', marginLeft: i === 0 ? 0 : GAP, padding: '14px 16px 16px', background: ICE.bg2, borderRadius: 14, borderTop: `5px solid ${ICE.line}` }}
          >
            <div style={{ display: 'flex', color: ICE.dim, fontSize: 20, height: 52 }}>{o.name}</div>
            <div style={{ display: 'flex', alignItems: 'baseline', marginTop: 6 }}>
              <span style={{ color: ICE.hi, fontSize: 44, letterSpacing: -1, lineHeight: 1 }}>{o.sens}</span>
              {o.unit !== '' && <span style={{ color: ICE.dim, fontSize: 24, marginLeft: 2 }}>{o.unit}</span>}
            </div>
            <div style={{ display: 'flex', height: 24, marginTop: 8 }}>{o.provisional && <Provisional size={20} />}</div>
          </div>
        ))}
      </div>
    </IceFrame>
  );
}

export async function GET(request: Request): Promise<Response> {
  const sp = new URL(request.url).searchParams;
  const q: Query = {};
  for (const key of ['game', 'sens', 'dpi']) {
    const all = sp.getAll(key);
    if (all.length > 0) q[key] = all;
  }
  const input = inputFromQuery(q);
  const model = input === null ? null : convertImageModel(input);
  return new ImageResponse(model === null ? <Plain /> : <Card m={model} />, { ...OG_SIZE, headers: { 'cache-control': CONVERT_IMAGE_CACHE } });
}
