"use client";

import { useEffect } from "react";

type ArticleViewBeaconProps = {
  articleId: string;
  categorySlug?: string | null;
  tags?: string[];
};

function getReferrerHost(): string | null {
  try {
    if (!document.referrer) return null;
    const host = new URL(document.referrer).hostname;
    if (!host || host === window.location.hostname) return null;
    return host;
  } catch {
    return null;
  }
}

function sendEvent(payload: Record<string, unknown>, preferBeacon = false) {
  const json = JSON.stringify(payload);
  if (preferBeacon && typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    const sent = navigator.sendBeacon("/api/reader/event", new Blob([json], { type: "application/json" }));
    if (sent) return;
  }
  void fetch("/api/reader/event", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: json,
    keepalive: true,
  });
}

function currentScrollPct(): number {
  const doc = document.documentElement;
  const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
  if (doc.scrollHeight <= window.innerHeight) return 100;
  return Math.max(0, Math.min(100, Math.round((window.scrollY / maxScroll) * 100)));
}

/**
 * First-party behavioral beacon for article pages:
 * 1. Marks the story as read on this device immediately on open (updating cookies + Supabase).
 * 2. Measures active visible reading time and max scroll depth, reporting engagement on exit.
 */
export function ArticleViewBeacon({ articleId, categorySlug = null, tags = [] }: ArticleViewBeaconProps) {
  useEffect(() => {
    const referrerHost = getReferrerHost();
    sendEvent({
      eventType: "article_open",
      articleId,
      categorySlug,
      tags,
      referrerHost,
    });

    let activeStart = document.visibilityState === "visible" ? Date.now() : null;
    let engagedMs = 0;
    let maxScrollPct = currentScrollPct();
    let lastReportedSeconds = 0;
    let lastReportedScroll = 0;

    const flushVisibleTime = () => {
      if (activeStart !== null) {
        engagedMs += Date.now() - activeStart;
        activeStart = document.visibilityState === "visible" ? Date.now() : null;
      }
    };

    const reportEngagement = (preferBeacon: boolean) => {
      flushVisibleTime();
      const engagedSeconds = Math.round(engagedMs / 1000);
      if (engagedSeconds <= lastReportedSeconds && maxScrollPct <= lastReportedScroll) return;
      if (engagedSeconds < 3 && maxScrollPct < 25) return;
      lastReportedSeconds = engagedSeconds;
      lastReportedScroll = maxScrollPct;
      sendEvent(
        {
          eventType: "article_engage",
          articleId,
          categorySlug,
          tags,
          engagedSeconds,
          maxScrollPct,
        },
        preferBeacon,
      );
    };

    const onScroll = () => {
      const pct = currentScrollPct();
      if (pct > maxScrollPct) maxScrollPct = pct;
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        reportEngagement(true);
        activeStart = null;
      } else {
        activeStart = Date.now();
      }
    };

    const onPageHide = () => {
      reportEngagement(true);
    };

    // Early milestone beacon so mobile sessions that close abruptly still record read engagement.
    const milestoneTimer = window.setTimeout(() => {
      if (document.visibilityState === "visible") reportEngagement(false);
    }, 15_000);

    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);

    return () => {
      window.clearTimeout(milestoneTimer);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      reportEngagement(true);
    };
    // Re-run only when navigating to a different article.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [articleId]);

  return null;
}
