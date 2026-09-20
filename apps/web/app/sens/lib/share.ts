import type { ShareableResultInput } from "../../api/r/types";

export async function createShare(input: ShareableResultInput): Promise<string> {
  const res = await fetch("/api/r", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error(`Share failed (${res.status})`);
  }
  const data = (await res.json()) as { id: string };
  return data.id;
}
