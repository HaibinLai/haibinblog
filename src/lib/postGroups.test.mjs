import assert from 'node:assert/strict';
import test from 'node:test';
import { groupPosts, isArticle, readingLink } from './postGroups.ts';

const post = (id, data = {}) => ({
  id,
  data: {
    title: id, category: 'Research', categories: [], tags: [], publishedAt: new Date('2026-11-28'),
    viewCount: 1, commentCount: 0, ...data,
  },
});

test('a translation pair has one stable list entry and two independent URLs', () => {
  const zh = post('wordpress/muon-zh', {
    translationKey: 'muon', language: 'zh-CN', tags: ['AI'], featuredRank: 2,
  });
  const en = post('muon-en', {
    translationKey: 'muon', language: 'en', slug: 'what-is-muon', tags: ['AI', 'ML'],
    category: 'Tutorials', publishedAt: new Date('2026-11-30'), viewCount: 3, commentCount: 2,
  });
  const groups = groupPosts([en, zh]);
  assert.deepEqual(groups, groupPosts([zh, en]));
  assert.equal(groups.length, 1);
  const [group] = groups;
  assert.equal(group.featured, zh);
  assert.deepEqual(group.publishedAt, zh.data.publishedAt);
  assert.deepEqual(group.latest, en.data.publishedAt);
  assert.deepEqual(group.categories, ['Research', 'Tutorials']);
  assert.deepEqual(group.tags, ['AI', 'ML']);
  assert.equal(group.views, 4);
  assert.equal(group.comments, 2);
  const link = readingLink(group, '/blog/');
  assert.equal(link.href, '/blog/posts/muon-zh/');
  assert.equal(link['data-en-href'], '/blog/posts/what-is-muon/');
});

test('drafts stay hidden and an English-only article stays available', () => {
  const en = post('a', { translationKey: 'a', language: 'en' });
  const zh = post('b', { translationKey: 'a', language: 'zh-CN', draft: true });
  const [group] = groupPosts([zh, en]);
  assert.deepEqual(group.versions, [en]);
  assert.equal(group.alternate, undefined);
  assert.equal(readingLink(group, '/').href, '/posts/a/');
  assert.equal(readingLink(group, '/')['data-en-href'], undefined);
});

test('similar titles or slugs alone never merge articles and fragments stay out of the feed', () => {
  const posts = [
    post('a', { title: 'Hello' }),
    post('a-en', { title: 'Hello', translationKey: 'a', language: 'en' }),
    post('b', { categories: ['Life-Fragments'] }),
  ];
  assert.equal(groupPosts(posts.filter(isArticle)).length, 2);
  assert.equal(groupPosts(posts).length, 3);
});

test('duplicate published languages still fail the build', () => {
  const data = { language: 'zh-CN', translationKey: 'shared' };
  assert.throws(() => groupPosts([post('a', data), post('b', data)]), /duplicate language/);
});
