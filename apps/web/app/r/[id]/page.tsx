import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadShare } from "../../api/r/store";
import { ResultBody } from "../../sens/components/ResultBody";

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const result = await loadShare(id);
  if (!result) return { title: "Sens Finder result" };
  return {
    title: `${result.metrics.recommendedCm360.toFixed(1)} cm/360 — Sens Finder`,
    description: `Recommended sensitivity from a 40-trial flick calibration, fidelity tier ${result.fidelity.tier}.`,
  };
}

export default async function SharedResultPage({ params }: Props) {
  const { id } = await params;
  const result = await loadShare(id);
  if (!result) notFound();

  return (
    <main className="container">
      <p style={{ fontSize: 13, color: "var(--sub)" }}>
        <Link href="/sens">Sens Finder</Link> result · shared {new Date(result.createdAt).toLocaleDateString()}
      </p>
      <h1>Someone&apos;s result</h1>
      <ResultBody
        metrics={result.metrics}
        fidelity={result.fidelity}
        conversionTable={result.conversionTable}
        cm360={result.cm360}
        dpi={result.dpi}
      />
      <p style={{ marginTop: 24 }}>
        <Link href="/sens">
          <button>Find your own</button>
        </Link>
      </p>
    </main>
  );
}
