/**
 * One or two letters standing in for a mod's icon when it has none: the first letters of the
 * first two words ("Carry On" → "CO", "CarryOn" → "CO"), or one letter for a single word.
 * Bracketed tags such as "[1.20]" or "(Fork)" are skipped.
 */
export function modInitials(name: string): string {
  const cleaned = name.replace(/[[({][^\])}]*[\])}]/g, " ");
  const words = cleaned
    // Split camelCase and letter/digit runs into their own words.
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (words.length === 0) return (name.trim().charAt(0) || "?").toUpperCase();
  const letters = words.slice(0, 2).map((w) => Array.from(w)[0]);
  return letters.join("").toUpperCase();
}
