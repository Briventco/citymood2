import { describe, expect, it } from "vitest";

import { defaultCategories } from "@/lib/content/categories";
import { buildHomepage } from "@/lib/homepage";
import { makeArticle } from "@/lib/testing";
import { rankArticlesForReader } from "./personalize";
import {
  detectDeviceType,
  emptyReaderProfile,
  parseReaderProfile,
  recordArticleEngageInProfile,
  recordArticleOpenInProfile,
  recordCategoryVisitInProfile,
  serializeReaderProfile,
} from "./profile";

const baseTime = Date.parse("2026-12-07T12:00:00.000Z");
const minutesAgo = (m: number) => new Date(baseTime - m * 60_000).toISOString();

describe("reader profile cookie serialization", () => {
  it("round-trips read IDs, category scores, and tag scores cleanly", () => {
    let profile = emptyReaderProfile(2, "device-abc");
    profile = recordArticleOpenInProfile(profile, {
      articleId: "a1",
      categorySlug: "politics-public-affairs",
      tags: ["badagry-west", "breaking"],
    });
    profile = recordArticleEngageInProfile(profile, {
      articleId: "a1",
      categorySlug: "politics-public-affairs",
      tags: ["badagry-west"],
      engagedSeconds: 45,
      maxScrollPct: 85,
    });
    profile = recordCategoryVisitInProfile(profile, "local-news");

    const encoded = serializeReaderProfile(profile);
    const decoded = parseReaderProfile(encoded, 2, "device-abc");

    expect(decoded.readIds).toEqual(["a1"]);
    expect(decoded.categoryScores["politics-public-affairs"]).toBeGreaterThan(decoded.categoryScores["local-news"]);
    expect(decoded.tagScores["badagry-west"]).toBeGreaterThan(0);
    // "breaking" is an operational tag and should not skew topic affinity.
    expect(decoded.tagScores["breaking"]).toBeUndefined();
  });

  it("handles malformed cookies gracefully", () => {
    const decoded = parseReaderProfile("not-valid-json!!!", 3, "dev-1");
    expect(decoded).toEqual(emptyReaderProfile(3, "dev-1"));
  });

  it("detects mobile, tablet, and desktop user agents", () => {
    expect(detectDeviceType("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148")).toBe("mobile");
    expect(detectDeviceType("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe("tablet");
    expect(detectDeviceType("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120.0.0.0")).toBe("desktop");
  });
});

describe("rankArticlesForReader", () => {
  const samplePool = () =>
    Array.from({ length: 12 }, (_, i) =>
      makeArticle({
        id: `art-${i + 1}`,
        slug: `story-${i + 1}`,
        category: defaultCategories[i % defaultCategories.length].slug,
        publishedAt: minutesAgo((i + 1) * 15),
        featured: i === 0,
      }),
    );

  it("rotates the lead story across refreshes on the same article pool", () => {
    const articles = samplePool();
    const leadVisit1 = rankArticlesForReader(articles, emptyReaderProfile(1, "dev-1")).leadId;
    const leadVisit2 = rankArticlesForReader(articles, emptyReaderProfile(2, "dev-1")).leadId;
    const leadVisit3 = rankArticlesForReader(articles, emptyReaderProfile(3, "dev-1")).leadId;

    expect(leadVisit1).not.toBeNull();
    expect(leadVisit2).not.toBeNull();
    expect(leadVisit3).not.toBeNull();
    expect(new Set([leadVisit1, leadVisit2, leadVisit3]).size).toBe(3);
  });

  it("pushes read articles below unread articles and replaces the lead once read", () => {
    const articles = samplePool();
    const firstVisit = rankArticlesForReader(articles, emptyReaderProfile(1, "dev-1"));
    expect(firstVisit.leadId).not.toBeNull();

    const afterReading = recordArticleOpenInProfile(emptyReaderProfile(1, "dev-1"), {
      articleId: firstVisit.leadId!,
      categorySlug: articles.find((a) => a.id === firstVisit.leadId)?.category,
    });

    const secondPass = rankArticlesForReader(articles, afterReading);
    expect(secondPass.leadId).not.toBe(firstVisit.leadId);
    // The read story is placed at the very end after all 11 unread stories.
    expect(secondPass.articles[secondPass.articles.length - 1].id).toBe(firstVisit.leadId);
  });

  it("prioritizes unread stories in categories the device prefers", () => {
    const articles = [
      makeArticle({ id: "loc-1", category: "local-news", publishedAt: minutesAgo(5) }),
      makeArticle({ id: "biz-1", category: "business-development", publishedAt: minutesAgo(10) }),
      makeArticle({ id: "cul-1", category: "culture-events", publishedAt: minutesAgo(15) }),
      makeArticle({ id: "cul-2", category: "culture-events", publishedAt: minutesAgo(20) }),
    ];

    const cultureFan = {
      ...emptyReaderProfile(1, "dev-culture"),
      categoryScores: { "culture-events": 12 },
    };

    const ranked = rankArticlesForReader(articles, cultureFan);
    expect(ranked.leadId).toBe("cul-1");
  });

  it("falls back to oldest-read stories when every article has been read", () => {
    const articles = [
      makeArticle({ id: "a1", publishedAt: minutesAgo(5) }),
      makeArticle({ id: "a2", publishedAt: minutesAgo(10) }),
      makeArticle({ id: "a3", publishedAt: minutesAgo(15) }),
    ];
    // readIds is newest-first: a1 was read most recently, a3 longest ago.
    const allRead = { ...emptyReaderProfile(1, "dev-1"), readIds: ["a1", "a2", "a3"] };
    const ranked = rankArticlesForReader(articles, allRead);
    expect(ranked.leadId).toBe("a3");
  });

  it("preserves homepage deduplication when combined with buildHomepage", () => {
    const articles = samplePool();
    const ranked = rankArticlesForReader(articles, emptyReaderProfile(2, "dev-1"));
    const home = buildHomepage(
      ranked.articles,
      defaultCategories,
      { leadId: ranked.leadId },
      { preserveOrder: true },
    );

    const blocks = [home.local, home.politics, home.business].flatMap((b) => (b ? [b.first, ...b.list] : []));
    const placed = [
      ...(home.lead ? [home.lead] : []),
      ...home.latest,
      ...home.topStories,
      ...blocks,
      ...(home.people?.articles ?? []),
      ...(home.culture ? [home.culture.feature, ...home.culture.related] : []),
      ...(home.tourism?.articles ?? []),
    ].map((a) => a.id);

    expect(home.lead?.id).toBe(ranked.leadId);
    expect(new Set(placed).size).toBe(placed.length);
  });
});
