/** Same normalisation as the backend (`svsm_core::version::normalize`): up to four numeric parts. */
export function normalizeVersion(version: string | null | undefined): number[] | null {
  if (!version) return null;
  const parts = version.match(/\d+/g);
  return parts ? parts.slice(0, 4).map(Number) : null;
}

/** Pre-release words and their order, as in `svsm_core::version` (`-alpha` < `-beta` < `-pre` < `-rc`). */
const PRE_RELEASE_RANK: Record<string, number> = {
  dev: 0,
  snapshot: 0,
  test: 0,
  alpha: 1,
  beta: 2,
  pre: 3,
  preview: 3,
  prerelease: 3,
  rc: 4,
};

/** `"1.2.0-rc.3"` -> release part `"1.2.0-"`, rank of `rc`, rest `".3"`; null when not a pre-release. */
function preRelease(version: string): { release: string; rank: number; rest: string } | null {
  const s = version.trim();
  let seenDigit = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c >= "0" && c <= "9") {
      seenDigit = true;
    } else if (c === "+" || /\s/.test(c)) {
      return null;
    } else if (/[a-z]/i.test(c) && seenDigit) {
      const word = /^[a-z]+/i.exec(s.slice(i))![0];
      const rank = PRE_RELEASE_RANK[word.toLowerCase()];
      return rank === undefined ? null : { release: s.slice(0, i), rank, rest: s.slice(i + word.length) };
    }
  }
  return null;
}

function compareParts(pa: number[], pb: number[]): number {
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Compares loose versions numerically; missing versions sort first. A pre-release sorts before its release (`1.0.0-rc.1` < `1.0.0`). */
export function compareVersions(a: string | null | undefined, b: string | null | undefined): number {
  const pa = normalizeVersion(a);
  const pb = normalizeVersion(b);
  if (!pa || !pb) return (pa ? 1 : 0) - (pb ? 1 : 0);
  const ra = preRelease(a!);
  const rb = preRelease(b!);
  if (ra || rb) {
    const ca = normalizeVersion(ra ? ra.release : a);
    const cb = normalizeVersion(rb ? rb.release : b);
    if (ca && cb) {
      const d = compareParts(ca, cb);
      if (d !== 0) return d;
      if (!ra) return 1;
      if (!rb) return -1;
      return ra.rank - rb.rank || compareParts(normalizeVersion(ra.rest) ?? [], normalizeVersion(rb.rest) ?? []);
    }
  }
  return compareParts(pa, pb);
}
