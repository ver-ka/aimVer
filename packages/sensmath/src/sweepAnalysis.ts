import type { SweepCandidateAggregate, SweepCandidateDef, SweepResult, SweepSessionRecord } from "@sens/sim";
import { bootstrapQuadraticVertexCI, median } from "./stats";

// The candidate set (0.8x-1.25x) is fixed, so its log-spread is a constant,
// not something computed per call.
const CANDIDATE_LOG_SPREAD = Math.log(1.25) - Math.log(0.8);

/**
 * Fits performance score against log(cm/360) as a quadratic across every
 * completed session, and reports "insensitive" (per the spec: pick by
 * feel, don't invent a precise answer) whenever the fit either has no
 * real interior maximum or the vertex CI is wider than the candidate
 * spread itself.
 */
export function analyzeSweep(sessions: SweepSessionRecord[], candidates: SweepCandidateDef[]): SweepResult {
  const completed = sessions.filter((s) => s.status === "complete");

  const scoresByCandidate = new Map<string, number[]>();
  for (const session of completed) {
    for (const block of session.blocksCompleted) {
      const list = scoresByCandidate.get(block.candidateId) ?? [];
      list.push(block.meanScore);
      scoresByCandidate.set(block.candidateId, list);
    }
  }

  const candidateAggregates: SweepCandidateAggregate[] = candidates.map((c) => {
    const scores = scoresByCandidate.get(c.id) ?? [];
    return {
      candidateId: c.id,
      multiplier: c.multiplier,
      cm360: c.cm360,
      n: scores.length,
      medianScore: scores.length ? median(scores) : 0,
    };
  });

  const groups = candidates
    .map((c) => ({ x: Math.log(c.cm360), ys: scoresByCandidate.get(c.id) ?? [] }))
    .filter((g) => g.ys.length > 0);

  const ci = bootstrapQuadraticVertexCI(groups, { seed: candidates.map((c) => c.id).join(",") });

  const notConcave = ci.fit.a >= 0;
  const wideCI = ci.high - ci.low > CANDIDATE_LOG_SPREAD;

  return {
    computedAt: Date.now(),
    sessionsUsed: completed.length,
    candidateAggregates,
    fit: { a: ci.fit.a, b: ci.fit.b, c: ci.fit.c },
    vertexCm360: Math.exp(ci.vertexX),
    ciLowCm360: Math.exp(ci.low),
    ciHighCm360: Math.exp(ci.high),
    insensitive: notConcave || wideCI,
  };
}
