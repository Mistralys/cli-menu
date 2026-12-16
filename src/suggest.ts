/** Maximum number of suggestions returned by `suggestSimilar()`. */
const MAX_SUGGESTIONS = 3;

/**
 * Edit distance between two strings: insert, delete, substitute, or swap two
 * adjacent characters (optimal string alignment). Counting a swap as one edit
 * matters because transposed letters (`biuld`) are the most common typo.
 */
function editDistance(a: string, b: string): number {
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    rows.push([i]);
  }
  for (let j = 1; j <= b.length; j++) {
    rows[0]![j] = j;
  }

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(
        rows[i - 1]![j]! + 1, // deletion
        rows[i]![j - 1]! + 1, // insertion
        rows[i - 1]![j - 1]! + cost, // substitution
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, rows[i - 2]![j - 2]! + 1); // transposition
      }
      rows[i]![j] = best;
    }
  }

  return rows[a.length]![b.length]!;
}

/**
 * Find the candidates that look like a mistyped `input`, closest first.
 *
 * A candidate qualifies when it starts with the input (an abbreviation such as
 * `bui` for `build`), or when its edit distance from the input is at most a
 * third of the input's length (minimum 1). Comparison ignores case. An exact
 * match is never suggested — the caller already knows that name.
 *
 * @param input      - What the user typed.
 * @param candidates - The valid names to compare against.
 * @returns Up to three candidates, ordered by distance, then by their original order.
 */
export function suggestSimilar(input: string, candidates: string[]): string[] {
  const needle = input.toLowerCase();
  if (needle === '') {
    return [];
  }
  const threshold = Math.max(1, Math.floor(needle.length / 3));

  return [...new Set(candidates)]
    .map((candidate, index) => {
      const name = candidate.toLowerCase();
      const distance = name.startsWith(needle) ? 0 : editDistance(needle, name);
      return { candidate, name, distance, index };
    })
    .filter((c) => c.name !== needle && c.distance <= threshold)
    .sort((a, b) => a.distance - b.distance || a.index - b.index)
    .slice(0, MAX_SUGGESTIONS)
    .map((c) => c.candidate);
}
