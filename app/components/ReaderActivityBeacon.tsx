"use client";

import { useEffect } from "react";

type ReaderActivityBeaconProps =
  | { eventType: "homepage_visit" }
  | { eventType: "category_visit"; categorySlug: string }
  | { eventType: "search"; searchQuery: string };

/** Lightweight first-party beacon for homepage, category, and search activity. */
export function ReaderActivityBeacon(props: ReaderActivityBeaconProps) {
  const key =
    props.eventType === "category_visit"
      ? `category:${props.categorySlug}`
      : props.eventType === "search"
        ? `search:${props.searchQuery}`
        : "homepage";

  useEffect(() => {
    let referrerHost: string | null = null;
    try {
      if (document.referrer) {
        const host = new URL(document.referrer).hostname;
        if (host && host !== window.location.hostname) referrerHost = host;
      }
    } catch {
      referrerHost = null;
    }

    const payload =
      props.eventType === "category_visit"
        ? { eventType: "category_visit", categorySlug: props.categorySlug, referrerHost }
        : props.eventType === "search"
          ? { eventType: "search", searchQuery: props.searchQuery, referrerHost }
          : { eventType: "homepage_visit", referrerHost };

    void fetch("/api/reader/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return null;
}
