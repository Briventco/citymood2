import type { Metadata } from "next";
import Link from "next/link";

import { StoryCard } from "@/app/components/StoryCard";
import { site } from "@/config/site";
import { categoryBySlug, getArticles, getCategories } from "@/lib/content";

export const metadata: Metadata = {
  title: `Latest news | ${site.name}`,
  description: "Latest published stories from Badagry and surrounding communities.",
};

export default async function LatestPage() {
  const now = new Date();
  const [articles, categories] = await Promise.all([getArticles(now), getCategories()]);

  return (
    <section className="mx-auto max-w-cm px-(--cm-gutter) py-10">
      <Link href="/" className="inline-flex min-h-11 items-center text-sm font-bold underline">
        ← Back to CityMood
      </Link>
      <div className="mt-3 border-t-[6px] border-cm-black pt-3">
        <p className="text-cm-kicker font-extrabold uppercase tracking-cm-caps">{site.name}</p>
        <h1 className="font-serif text-cm-feature font-bold">Latest news</h1>
        <p className="mt-2 max-w-2xl text-cm-standfirst text-cm-ink">
          Latest published stories from Badagry and surrounding communities.
        </p>
      </div>
      {articles.length > 0 ? (
        <div className="mt-8 grid gap-7 border-t border-cm-rule pt-6 sm:grid-cols-2 lg:grid-cols-3">
          {articles.map((article) => (
            <StoryCard
              key={article.id}
              article={article}
              category={categoryBySlug(categories, article.category)}
              variant="standard"
              headingLevel={2}
            />
          ))}
        </div>
      ) : (
        <p className="mt-8 border-t border-cm-rule pt-6 text-cm-ink">
          The CityMood newsroom hasn’t published any stories yet. Please check back soon.
        </p>
      )}
    </section>
  );
}
