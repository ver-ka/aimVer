import { ImageResponse } from "next/og";
import { loadShare } from "../../api/r/store";

export const runtime = "nodejs";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await loadShare(id);

  const cm360 = result ? result.metrics.recommendedCm360.toFixed(1) : "?";
  const tier = result ? result.fidelity.tier : "?";

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: "#0b0c0f",
          color: "#e5e7eb",
        }}
      >
        <div style={{ display: "flex", fontSize: 28, color: "#6b7280", letterSpacing: 4 }}>SENS FINDER</div>
        <div style={{ display: "flex", fontSize: 140, fontWeight: 700, marginTop: 16 }}>{cm360}</div>
        <div style={{ display: "flex", fontSize: 36, color: "#7dd3fc" }}>cm/360</div>
        <div style={{ display: "flex", fontSize: 24, color: "#6b7280", marginTop: 28 }}>{`Fidelity tier ${tier}`}</div>
      </div>
    ),
    { ...size },
  );
}
