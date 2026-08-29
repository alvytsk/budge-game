import type { ReadinessBody } from "@/shared/api";

/** «в 1 теме», «в 2 темах». The prepositional plural is one form in
 * Russian, so only the 1/21/31 singular is special — and 11 is not one of
 * them. */
function themes(count: number): string {
  const singular = count % 10 === 1 && count % 100 !== 11;
  return `${count} ${singular ? "теме" : "темах"}`;
}

/** §D: there are three reasons, they are independent, and every one that
 * holds gets named.
 *
 * An empty array means "everything is covered" — the caller decides
 * whether to show anything in its place. */
export function shortfallOf(readiness: ReadinessBody): string[] {
  const missing: string[] = [];
  const ordinaryNeeded = readiness.cells - readiness.players;
  if (readiness.ordinary_available < ordinaryNeeded) {
    missing.push(`обычных тем ${readiness.ordinary_available} из ${ordinaryNeeded}`);
  }
  if (readiness.secrets_available < readiness.players) {
    missing.push(`секретных тем ${readiness.secrets_available} из ${readiness.players}`);
  }
  if (readiness.thin.length > 0) {
    // A count, not the names. The threshold is 40 against a demo that
    // seeds three pictures a theme, so «мало картинок» is the ordinary
    // state of a young library, and naming every theme turned the line
    // into sixteen titles on the setup screen — unreadable at exactly the
    // moment the operator is looking for the two reasons above it, which
    // are the ones that actually stop a deal. Which themes is a question
    // the library screen answers, in the list where they can be fixed.
    missing.push(`мало картинок в ${themes(readiness.thin.length)} (порог ${readiness.threshold})`);
  }
  return missing;
}
