import { NextRequest, NextResponse } from "next/server";
import { generateId } from "./id";
import { checkRateLimit } from "./rateLimit";
import { saveShare } from "./store";
import type { ShareableResult, ShareableResultInput } from "./types";

const MAX_BODY_BYTES = 20_000;
const MAX_ARRAY_LEN = 50;

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function isValidMetrics(m: unknown): boolean {
  if (!m || typeof m !== "object") return false;
  const r = m as Record<string, unknown>;
  return (
    isFiniteNumber(r.recommendedCm360) &&
    isFiniteNumber(r.ciLow) &&
    isFiniteNumber(r.ciHigh) &&
    isFiniteNumber(r.kCiLow) &&
    isFiniteNumber(r.kCiHigh) &&
    isFiniteNumber(r.medianGain) &&
    Array.isArray(r.kByTheta) &&
    r.kByTheta.length <= MAX_ARRAY_LEN &&
    Array.isArray(r.directional) &&
    r.directional.length <= MAX_ARRAY_LEN &&
    typeof r.risingWithDistance === "boolean" &&
    typeof r.directionalAsymmetry === "boolean" &&
    typeof r.accelerationDetected === "boolean"
  );
}

function isValidFidelity(f: unknown): boolean {
  if (!f || typeof f !== "object") return false;
  const r = f as Record<string, unknown>;
  return (
    typeof r.rawInput === "boolean" &&
    typeof r.browser === "string" &&
    r.browser.length <= 300 &&
    isFiniteNumber(r.refreshHz) &&
    isFiniteNumber(r.frameDropPct) &&
    isFiniteNumber(r.measuredInputHz) &&
    (r.tier === "A" || r.tier === "B" || r.tier === "C")
  );
}

function isValidBody(body: unknown): body is ShareableResultInput {
  if (!body || typeof body !== "object") return false;
  const b = body as Record<string, unknown>;
  return (
    isFiniteNumber(b.cm360) &&
    isFiniteNumber(b.dpi) &&
    isValidMetrics(b.metrics) &&
    isValidFidelity(b.fidelity) &&
    Array.isArray(b.conversionTable) &&
    b.conversionTable.length <= MAX_ARRAY_LEN
  );
}

function clientKey(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  return fwd ? fwd.split(",")[0].trim() : "unknown";
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!checkRateLimit(clientKey(req))) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "payload_too_large" }, { status: 413 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  if (!isValidBody(body)) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const result: ShareableResult = { id: generateId(), createdAt: Date.now(), ...body };
  await saveShare(result);

  return NextResponse.json({ id: result.id }, { status: 201 });
}
