// First-party anonymous reader profile stored in a compact cookie so we can
// mark stories as read, learn per-device category/tag preferences, and rotate
// the homepage on every visit without requiring sign-in.

export const READER_DEVICE_COOKIE = "cm_did";
export const READER_VISIT_COOKIE = "cm_v";
export const READER_PROFILE_COOKIE = "cm_rp";

export const READER_COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

export const DEVICE_ID_HEADER = "x-cm-did";
export const VISIT_HEADER = "x-cm-visit";

export type DeviceType = "mobile" | "tablet" | "desktop" | "unknown";

export type ReaderProfile = {
  /** Anonymous per-device token (never exposed to client scripts). */
  deviceId: string | null;
  /** Homepage visit / refresh count for rotation. */
  visit: number;
  /** Most recently read article IDs, newest first. */
  readIds: string[];
  /** Category slug -> cumulative engagement weight. */
  categoryScores: Record<string, number>;
  /** Tag slug -> cumulative engagement weight. */
  tagScores: Record<string, number>;
};

type CompactCookiePayload = {
  r?: unknown;
  c?: unknown;
  t?: unknown;
};

const MAX_READ_IDS = 50;
const MAX_CATEGORIES = 10;
const MAX_TAGS = 12;

export function emptyReaderProfile(visit = 0, deviceId: string | null = null): ReaderProfile {
  return {
    deviceId,
    visit: Number.isFinite(visit) && visit > 0 ? Math.floor(visit) : 0,
    readIds: [],
    categoryScores: {},
    tagScores: {},
  };
}

function cleanScoreMap(input: unknown, maxEntries: number): Record<string, number> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const entries = Object.entries(input as Record<string, unknown>)
    .map(([key, value]) => [key.trim().slice(0, 64), typeof value === "number" ? value : Number(value)] as const)
    .filter(([key, value]) => key.length > 0 && Number.isFinite(value) && value > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxEntries)
    .map(([key, value]) => [key, Math.round(value * 100) / 100] as const);
  return Object.fromEntries(entries);
}

function cleanIdList(input: unknown, maxItems: number): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 64 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function parseReaderProfile(
  rawCookie: string | undefined,
  visit = 0,
  deviceId: string | null = null,
): ReaderProfile {
  const base = emptyReaderProfile(visit, deviceId);
  if (!rawCookie) return base;
  try {
    const json = Buffer.from(rawCookie, "base64url").toString("utf8");
    const parsed = JSON.parse(json) as CompactCookiePayload;
    return {
      deviceId: base.deviceId,
      visit: base.visit,
      readIds: cleanIdList(parsed.r, MAX_READ_IDS),
      categoryScores: cleanScoreMap(parsed.c, MAX_CATEGORIES),
      tagScores: cleanScoreMap(parsed.t, MAX_TAGS),
    };
  } catch {
    return base;
  }
}

export function serializeReaderProfile(profile: ReaderProfile): string {
  const payload = {
    r: cleanIdList(profile.readIds, MAX_READ_IDS),
    c: cleanScoreMap(profile.categoryScores, MAX_CATEGORIES),
    t: cleanScoreMap(profile.tagScores, MAX_TAGS),
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function bumpScore(map: Record<string, number>, key: string | null | undefined, delta: number, maxEntries: number) {
  const normalized = key?.trim().toLowerCase().slice(0, 64);
  if (!normalized || delta <= 0) return map;
  return cleanScoreMap({ ...map, [normalized]: (map[normalized] ?? 0) + delta }, maxEntries);
}

function prependReadId(list: string[], articleId: string): string[] {
  const clean = articleId.trim();
  if (!clean) return list;
  return [clean, ...list.filter((id) => id !== clean)].slice(0, MAX_READ_IDS);
}

export function recordArticleOpenInProfile(
  profile: ReaderProfile,
  input: { articleId: string; categorySlug?: string | null; tags?: string[] },
): ReaderProfile {
  let categoryScores = bumpScore(profile.categoryScores, input.categorySlug, 1.5, MAX_CATEGORIES);
  let tagScores = profile.tagScores;
  for (const tag of (input.tags ?? []).slice(0, 5)) {
    if (tag === "breaking") continue;
    tagScores = bumpScore(tagScores, tag, 0.75, MAX_TAGS);
  }
  categoryScores = cleanScoreMap(categoryScores, MAX_CATEGORIES);
  return {
    ...profile,
    readIds: prependReadId(profile.readIds, input.articleId),
    categoryScores,
    tagScores,
  };
}

export function recordArticleEngageInProfile(
  profile: ReaderProfile,
  input: {
    articleId: string;
    categorySlug?: string | null;
    tags?: string[];
    engagedSeconds: number;
    maxScrollPct: number;
  },
): ReaderProfile {
  const seconds = Math.max(0, Math.min(input.engagedSeconds, 300));
  const scroll = Math.max(0, Math.min(input.maxScrollPct, 100));
  const completedBonus = scroll >= 75 || seconds >= 30 ? 2 : 0;
  const weight = Math.round((seconds * 0.04 + completedBonus) * 100) / 100;

  let categoryScores = bumpScore(profile.categoryScores, input.categorySlug, weight, MAX_CATEGORIES);
  let tagScores = profile.tagScores;
  const tagWeight = Math.round(weight * 0.4 * 100) / 100;
  for (const tag of (input.tags ?? []).slice(0, 5)) {
    if (tag === "breaking") continue;
    tagScores = bumpScore(tagScores, tag, tagWeight, MAX_TAGS);
  }
  categoryScores = cleanScoreMap(categoryScores, MAX_CATEGORIES);

  return {
    ...profile,
    readIds: prependReadId(profile.readIds, input.articleId),
    categoryScores,
    tagScores,
  };
}

export function recordCategoryVisitInProfile(profile: ReaderProfile, categorySlug: string | null | undefined): ReaderProfile {
  return {
    ...profile,
    categoryScores: bumpScore(profile.categoryScores, categorySlug, 0.75, MAX_CATEGORIES),
  };
}

export function detectDeviceType(userAgent: string): DeviceType {
  const ua = userAgent.toLowerCase();
  if (!ua) return "unknown";
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(ua)) return "tablet";
  if (/mobile|iphone|ipod|android|blackberry|iemobile|opera mini/i.test(ua)) return "mobile";
  if (/mozilla|chrome|safari|firefox|edg|opera/i.test(ua)) return "desktop";
  return "unknown";
}
