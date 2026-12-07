import type { Article } from "@/lib/content/types";
import type { ReaderProfile } from "./profile";

// Deterministic, fast string hash (FNV-1a 32-bit) -> [0, 1).
function hashToUnit(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

export function hasReaderSignals(reader: ReaderProfile | undefined): reader is ReaderProfile {
  if (!reader) return false;
  return (
    reader.visit > 0 ||
    reader.readIds.length > 0 ||
    Object.keys(reader.categoryScores).length > 0 ||
    Object.keys(reader.tagScores).length > 0
  );
}

/**
 * Ranks published articles for a specific anonymous device so that:
 * 1. Unread stories always rank above already-read stories (if all are read, oldest-read surfaces first).
 * 2. Stories matching categories and tags this device engages with get a strong preference boost.
 * 3. Every refresh (`reader.visit`) rotates the lead story and refreshes the card order so the
 *    homepage feels alive even when the same pool of stories is published.
 */
export function rankArticlesForReader(
  articles: Article[],
  reader: ReaderProfile,
): { articles: Article[]; leadId: string | null } {
  if (articles.length === 0) return { articles: [], leadId: null };

  const readIndex = new Map<string, number>();
  reader.readIds.forEach((id, idx) => readIndex.set(id, idx));

  const maxCatScore = Math.max(0, ...Object.values(reader.categoryScores));
  const maxTagScore = Math.max(0, ...Object.values(reader.tagScores));
  const hasAffinity = maxCatScore > 0 || maxTagScore > 0;

  const affinityFor = (article: Article): number => {
    const catNorm =
      maxCatScore > 0 && article.category ? (reader.categoryScores[article.category] ?? 0) / maxCatScore : 0;
    let tagNorm = 0;
    if (maxTagScore > 0 && article.tags.length > 0) {
      const bestTag = Math.max(...article.tags.map((tag) => reader.tagScores[tag] ?? 0));
      tagNorm = bestTag / maxTagScore;
    }
    return catNorm * 0.8 + tagNorm * 0.2;
  };

  const unread = articles.filter((a) => !readIndex.has(a.id));
  // For read articles, put the oldest-read first (highest index in newest-first readIds).
  const read = articles
    .filter((a) => readIndex.has(a.id))
    .sort((a, b) => (readIndex.get(b.id) ?? 0) - (readIndex.get(a.id) ?? 0));

  const visit = Math.max(1, reader.visit);
  const seedBase = `${reader.deviceId ?? "anon"}:${visit}`;

  // Score a pool of articles combining recency, device affinity, editorial featured flag, and per-visit rotation.
  const scorePool = (pool: Article[]) => {
    const total = Math.max(1, pool.length - 1);
    const baseRanked = pool
      .map((article, idx) => {
        const recency = 1 - idx / total;
        const affinity = affinityFor(article);
        const featuredBonus = article.featured ? 0.15 : 0;
        const baseScore = hasAffinity
          ? affinity * 0.5 + recency * 0.35 + featuredBonus
          : recency * 0.85 + featuredBonus;
        const jitter = hashToUnit(`${seedBase}:${article.id}`);
        return { article, baseScore, visitScore: baseScore * 0.65 + jitter * 0.35 };
      });

    return baseRanked;
  };

  const scoredUnread = scorePool(unread);
  const scoredRead = scorePool(read);

  // Build lead candidates from the unread pool (falling back to read pool if everything has been read).
  const primaryPool = scoredUnread.length > 0 ? scoredUnread : scoredRead;
  const imageCandidates = [...primaryPool]
    .filter((item) => Boolean(item.article.image))
    .sort((a, b) => b.baseScore - a.baseScore);
  const fallbackCandidates = [...primaryPool].sort((a, b) => b.baseScore - a.baseScore);
  const leadPool = (imageCandidates.length > 0 ? imageCandidates : fallbackCandidates).slice(0, 12);

  // Rotate lead cleanly across refreshes: visit 1 -> #0, visit 2 -> #1, visit 3 -> #2, etc.
  const leadPick = leadPool.length > 0 ? leadPool[(visit - 1) % leadPool.length].article : null;

  // Sort remaining unread by visitScore (blending affinity + freshness + per-refresh rotation),
  // then append read articles (oldest-read first) so read stories never crowd out unread ones.
  const orderedUnread = [...scoredUnread]
    .sort((a, b) => b.visitScore - a.visitScore)
    .map((item) => item.article);

  const orderedRead = read;
  const combined = [...orderedUnread, ...orderedRead];

  if (!leadPick) return { articles: combined, leadId: null };

  const withoutLead = combined.filter((a) => a.id !== leadPick.id);
  return {
    articles: [leadPick, ...withoutLead],
    leadId: leadPick.id,
  };
}
