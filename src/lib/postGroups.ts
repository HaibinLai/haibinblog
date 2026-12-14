import type { CollectionEntry } from 'astro:content';

export type Post = CollectionEntry<'posts'>;

export const postSlug = (post: Post) => post.data.slug ?? post.id.replace(/^wordpress\//, '');
export const postHref = (post: Post, base: string) => `${base}posts/${postSlug(post)}/`;
export const isArticle = ({ data }: Post) => ![data.category, ...data.categories]
  .some((name) => ['fragments', 'life-fragments'].includes(name.trim().toLowerCase()));

// Apply each list's visibility rules before grouping. An unpublished translation
// must never be offered as an alternative to a visible post.
export function groupPosts(posts: Post[]) {
  const groups = new Map<string, Post[]>();
  for (const post of posts) {
    if (post.data.draft) continue;
    const key = post.data.translationKey ? `translation:${post.data.translationKey}` : `post:${post.id}`;
    const versions = groups.get(key) ?? [];
    if (versions.some((other) => other.data.language === post.data.language)) {
      throw new Error(`Translation group "${post.data.translationKey}" contains duplicate language entries.`);
    }
    versions.push(post);
    groups.set(key, versions);
  }

  return Array.from(groups.values(), (versions) => {
    // Keep a stable slug for filtering and scroll tracking regardless of the reader's preference.
    versions.sort((a, b) => Number(a.data.language === 'en') - Number(b.data.language === 'en'));
    const primary = versions[0];
    const alternate = versions.at(1);
    const featured = versions.filter((post) => post.data.featuredRank !== undefined)
      .sort((a, b) => a.data.featuredRank! - b.data.featuredRank!)[0];
    return {
      primary, alternate, versions, featured, slug: postSlug(primary),
      cover: versions.find(({ data }) => data.cardImage) ?? primary,
      publishedAt: new Date(Math.min(...versions.map(({ data }) => +data.publishedAt))),
      latest: new Date(Math.max(...versions.flatMap(({ data }) => [+data.publishedAt, +(data.updatedAt ?? data.publishedAt)]))),
      categories: [...new Set(versions.map(({ data }) => data.category))],
      tags: [...new Set(versions.flatMap(({ data }) => data.tags))],
      views: versions.reduce((total, post) => total + post.data.viewCount, 0),
      comments: versions.reduce((total, post) => total + post.data.commentCount, 0),
    };
  }).sort((a, b) => +b.publishedAt - +a.publishedAt || a.slug.localeCompare(b.slug));
}

export type PostGroup = ReturnType<typeof groupPosts>[number];

export function readingLink({ primary, alternate }: PostGroup, base: string) {
  return {
    href: postHref(primary, base),
    'data-en-href': alternate ? postHref(alternate, base) : undefined,
    hreflang: primary.data.language,
  };
}
