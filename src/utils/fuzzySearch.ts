/**
 * Lightweight, typo-tolerant fuzzy search utility tailored for Universiti Malaya
 * campus names, room codes, residential colleges (KK1-KK13), faculties, transit stops,
 * and community places.
 */

export interface FuzzyTargetFields {
  primary: string;
  code?: string;
  secondary?: string;
  keywords?: string;
}

const TOKEN_SYNONYMS: Record<string, string[]> = {
  library: ['perpustakaan', 'main library'],
  perpustakaan: ['library'],
  main: ['utama'],
  utama: ['main'],
  lake: ['tasik'],
  tasik: ['lake'],
  mosque: ['masjid', 'surau'],
  surau: ['prayer', 'musolla'],
  engineering: ['kejuruteraan', 'fk'],
  kejuruteraan: ['engineering', 'fk'],
  computer: ['fsktm', 'fcsit', 'komputer'],
  komputer: ['fsktm', 'fcsit', 'computer'],
  fcsit: ['fsktm'],
  fsktm: ['fcsit'],
  hospital: ['ppum', 'ummc', 'umsc'],
  ppum: ['ummc', 'hospital'],
  ummc: ['ppum', 'hospital'],
  hostel: ['kolej', 'kk'],
  college: ['kolej', 'kk'],
  kolej: ['college', 'kk'],
  gate: ['pintu'],
  bus: ['shuttle', 'rapidkl'],
  shuttle: ['bus'],
  train: ['lrt', 'mrt'],
  cafe: ['coffee', 'kafe'],
  kafe: ['cafe', 'coffee'],
};

export function normalizeSearchText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[&/_.,:;()[\]{}'"`+\-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactAlnum(input: string): string {
  return input.replace(/[^a-z0-9]/g, '');
}

/**
 * Computes Optimal String Alignment (restricted Damerau-Levenshtein) distance
 * with early cut-off when distance clearly exceeds `maxDist`.
 */
export function damerauDistanceBounded(a: string, b: string, maxDist: number): number {
  const n = a.length;
  const m = b.length;
  if (a === b) return 0;
  if (Math.abs(n - m) > maxDist) return maxDist + 1;
  if (n === 0) return m;
  if (m === 0) return n;

  const cols = m + 1;
  const prev2 = new Int32Array(cols);
  const prev1 = new Int32Array(cols);
  const curr = new Int32Array(cols);

  for (let j = 0; j <= m; j++) {
    prev1[j] = j;
  }

  for (let i = 1; i <= n; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);

    for (let j = 1; j <= m; j++) {
      const cb = b.charCodeAt(j - 1);
      const cost = ca === cb ? 0 : 1;
      let val = Math.min(
        prev1[j] + 1,
        curr[j - 1] + 1,
        prev1[j - 1] + cost,
      );

      if (
        i > 1 &&
        j > 1 &&
        ca === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === cb
      ) {
        const trans = prev2[j - 2] + cost;
        if (trans < val) val = trans;
      }

      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }

    if (rowMin > maxDist) {
      return maxDist + 1;
    }

    for (let j = 0; j <= m; j++) {
      prev2[j] = prev1[j];
      prev1[j] = curr[j];
    }
  }

  return prev1[m];
}

function maxEditsForToken(len: number): number {
  if (len <= 2) return 0;
  if (len <= 5) return 1;
  return 2;
}

function isOrderedSubsequence(needle: string, haystack: string): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  let ni = 0;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi++) {
    if (haystack.charCodeAt(hi) === needle.charCodeAt(ni)) {
      ni += 1;
    }
  }
  return ni === needle.length;
}

interface PreparedTarget {
  primaryNorm: string;
  primaryCompact: string;
  codeNorm: string;
  codeCompact: string;
  secondaryNorm: string;
  fullHaystack: string;
  fullCompact: string;
  primaryWords: string[];
  allWords: string[];
  primaryAcronym: string;
  allAcronym: string;
}

function prepareTarget(fields: FuzzyTargetFields): PreparedTarget {
  const primaryNorm = normalizeSearchText(fields.primary);
  const codeNorm = normalizeSearchText(fields.code ?? '');
  const secondaryNorm = normalizeSearchText(fields.secondary ?? '');
  const keywordsNorm = normalizeSearchText(fields.keywords ?? '');
  const fullHaystack = [primaryNorm, codeNorm, secondaryNorm, keywordsNorm].filter(Boolean).join(' ');

  const primaryWords = primaryNorm ? primaryNorm.split(' ') : [];
  const allWords = fullHaystack ? Array.from(new Set(fullHaystack.split(' '))) : [];

  return {
    primaryNorm,
    primaryCompact: compactAlnum(primaryNorm),
    codeNorm,
    codeCompact: compactAlnum(codeNorm),
    secondaryNorm,
    fullHaystack,
    fullCompact: compactAlnum(fullHaystack),
    primaryWords,
    allWords,
    primaryAcronym: primaryWords.map((w) => w[0] ?? '').join(''),
    allAcronym: allWords.map((w) => w[0] ?? '').join(''),
  };
}

function scoreSingleToken(token: string, target: PreparedTarget): number {
  // 1. Exact or prefix match against code or primary title words
  if (target.codeNorm && target.codeNorm === token) return 90;
  if (target.codeCompact && target.codeCompact === token) return 88;
  if (target.codeNorm && target.codeNorm.startsWith(token)) return 64;

  if (target.primaryWords.some((w) => w === token)) return 56;
  if (target.primaryWords.some((w) => w.startsWith(token))) return 46;
  if (target.primaryNorm.includes(token)) return 36;

  // 2. Acronym / ordered subsequence on primary words (e.g. "dtc", "fskm", "vrsti")
  if (token.length >= 2 && target.primaryAcronym.includes(token)) {
    return target.primaryAcronym.startsWith(token) ? 54 : 38;
  }

  // 3. Direct substring anywhere in full metadata / keywords
  if (target.fullHaystack.includes(token)) return 26;
  if (token.length >= 3 && target.fullCompact.includes(token)) return 24;

  // 4. Synonym expansion check (e.g. "lake" -> "tasik", "fcsit" -> "fsktm")
  const synonyms = TOKEN_SYNONYMS[token];
  if (synonyms) {
    for (const syn of synonyms) {
      if (target.primaryNorm.includes(syn) || target.codeNorm === syn) return 32;
      if (target.fullHaystack.includes(syn)) return 22;
    }
  }

  // 5. Bounded Damerau-Levenshtein typo tolerance against individual words & code
  const maxEdits = maxEditsForToken(token.length);
  if (maxEdits > 0) {
    let bestWordScore = 0;

    if (target.codeCompact && Math.abs(target.codeCompact.length - token.length) <= maxEdits) {
      const dist = damerauDistanceBounded(token, target.codeCompact, maxEdits);
      if (dist <= maxEdits) {
        bestWordScore = Math.max(bestWordScore, 52 - dist * 16);
      }
    }

    for (const word of target.primaryWords) {
      if (word.length < 2) continue;
      if (Math.abs(word.length - token.length) <= maxEdits) {
        const dist = damerauDistanceBounded(token, word, maxEdits);
        if (dist <= maxEdits) {
          bestWordScore = Math.max(bestWordScore, 42 - dist * 13);
        }
      } else if (
        token.length >= 4 &&
        word.length > token.length &&
        word[0] === token[0] &&
        isOrderedSubsequence(token, word)
      ) {
        bestWordScore = Math.max(bestWordScore, 24);
      } else if (word.length > token.length + 1) {
        // Typo against the prefix of a longer word (e.g. "perputa" vs "perpustakaan")
        const prefixSlice = word.slice(0, Math.min(word.length, token.length + 1));
        const dist = damerauDistanceBounded(token, prefixSlice, maxEdits);
        if (dist <= maxEdits) {
          bestWordScore = Math.max(bestWordScore, 30 - dist * 10);
        }
      }
    }

    if (bestWordScore > 0) return bestWordScore;

    for (const word of target.allWords) {
      if (word.length < 2) continue;
      if (Math.abs(word.length - token.length) <= maxEdits) {
        const dist = damerauDistanceBounded(token, word, maxEdits);
        if (dist <= maxEdits) {
          bestWordScore = Math.max(bestWordScore, 28 - dist * 10);
        }
      }
    }

    if (bestWordScore > 0) return bestWordScore;
  }

  // 6. Fallback ordered subsequence if token is 3+ chars and shares starting letter
  if (token.length >= 3) {
    for (const word of target.primaryWords) {
      if (word.length >= token.length && word[0] === token[0] && isOrderedSubsequence(token, word)) {
        return 16;
      }
    }
  }

  return 0;
}

/**
 * Returns a positive relevance score (> 0) if `query` matches `fields` (including typos,
 * transpositions, missing spaces like "kk 12" <-> "kk12", and acronyms), or 0 when unrelated.
 */
export function scoreFuzzyMatch(query: string, fields: FuzzyTargetFields): number {
  const qNorm = normalizeSearchText(query);
  if (!qNorm) return 1;

  const target = prepareTarget(fields);
  const qCompact = compactAlnum(qNorm);

  // Full-string strong exact/prefix boosts
  let baseBoost = 0;
  if (target.codeNorm && (target.codeNorm === qNorm || target.codeCompact === qCompact)) {
    baseBoost = 240;
  } else if (target.primaryNorm === qNorm || (qCompact.length >= 2 && target.primaryCompact === qCompact)) {
    baseBoost = 200;
  } else if (
    (target.codeNorm && target.codeNorm.startsWith(qNorm)) ||
    (target.codeCompact && qCompact.length >= 2 && target.codeCompact.startsWith(qCompact))
  ) {
    baseBoost = 140;
  } else if (
    target.primaryNorm.startsWith(qNorm) ||
    (qCompact.length >= 3 && target.primaryCompact.startsWith(qCompact))
  ) {
    baseBoost = 120;
  } else if (target.secondaryNorm.startsWith(qNorm)) {
    baseBoost = 100;
  } else if (target.primaryNorm.includes(qNorm) || (qCompact.length >= 3 && target.primaryCompact.includes(qCompact))) {
    baseBoost = 72;
  } else if (qCompact.length >= 3 && target.fullCompact.includes(qCompact)) {
    baseBoost = 56;
  }

  if (baseBoost >= 200) {
    return baseBoost + 60;
  }

  // Compact query match without spaces (e.g. user typed "klsentral" or "tasikvarsiti")
  if (baseBoost === 0 && qCompact.length >= 5) {
    const compactMaxEdits = qCompact.length >= 8 ? 2 : 1;
    if (
      target.primaryCompact &&
      Math.abs(target.primaryCompact.length - qCompact.length) <= compactMaxEdits
    ) {
      const cDist = damerauDistanceBounded(qCompact, target.primaryCompact, compactMaxEdits);
      if (cDist <= compactMaxEdits) {
        return 110 - cDist * 20;
      }
    }
    // Compare against sliding windows over concatenated words
    if (target.primaryWords.length >= 2) {
      for (let i = 0; i < target.primaryWords.length - 1; i++) {
        const pair = target.primaryWords[i] + target.primaryWords[i + 1];
        if (Math.abs(pair.length - qCompact.length) <= compactMaxEdits) {
          const pDist = damerauDistanceBounded(qCompact, pair, compactMaxEdits);
          if (pDist <= compactMaxEdits) {
            return 92 - pDist * 18;
          }
        }
      }
    }
  }

  const tokens = qNorm.split(' ').filter(Boolean);
  if (tokens.length === 0) return baseBoost > 0 ? baseBoost : 1;

  // All query tokens must match (allowing fuzzy edit distance per token)
  let tokenTotal = 0;
  for (const tok of tokens) {
    const tokScore = scoreSingleToken(tok, target);
    if (tokScore <= 0) {
      // Allow compact joined query to still rescue e.g. "k l sentral" -> "kl sentral"
      if (baseBoost > 0) {
        return baseBoost;
      }
      return 0;
    }
    tokenTotal += tokScore;
  }

  const avgTokenScore = tokenTotal / tokens.length;
  return baseBoost + Math.round(avgTokenScore);
}
