import { lstat, readFile, readdir, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';

const maxNoteBytes = 1_000_000;

export async function findVault() {
  const configured = process.env.PUBLISHER_OBSIDIAN_VAULT;
  if (configured) return realpath(path.resolve(configured));

  let settings;
  try {
    settings = JSON.parse(await readFile(path.join(os.homedir(), 'Library/Application Support/obsidian/obsidian.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const vaults = Object.values(settings.vaults || {});
  const selected = vaults.find((vault) => vault.open) || vaults.sort((a, b) => b.ts - a.ts)[0];
  return selected?.path ? realpath(selected.path) : null;
}

function noteId(value) {
  const id = String(value || '');
  if (!id.endsWith('.md') || path.isAbsolute(id) || id.includes('\\') || id.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('笔记路径无效');
  }
  return id;
}

export async function listVaultNotes(vault, query = '') {
  const root = await realpath(vault);
  const matching = [];
  const needle = String(query).trim().toLocaleLowerCase();

  async function visit(directory, prefix = '') {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const id = path.posix.join(prefix, entry.name);
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(filename, id);
      else if (entry.isFile() && id.endsWith('.md') && (!needle || id.toLocaleLowerCase().includes(needle))) {
        const info = await stat(filename);
        matching.push({ id, title: path.basename(id, '.md'), modifiedAt: info.mtime.toISOString() });
      }
    }
  }

  await visit(root);
  matching.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || a.id.localeCompare(b.id));
  return { vault: path.basename(root), notes: matching.slice(0, 80), total: matching.length };
}

export async function readVaultNote(vault, requestedId) {
  const root = await realpath(vault);
  const id = noteId(requestedId);
  const filename = path.resolve(root, id);
  if (!filename.startsWith(`${root}${path.sep}`)) throw new Error('笔记路径无效');
  const actual = await realpath(filename);
  if (!actual.startsWith(`${root}${path.sep}`)) throw new Error('不能读取库外的文件');
  const info = await lstat(filename);
  if (!info.isFile() || info.size > maxNoteBytes) throw new Error('只能导入小于 1 MB 的 Markdown 笔记');

  const source = await readFile(filename, 'utf8');
  const block = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const metadata = block ? yaml.load(block[1], { schema: yaml.JSON_SCHEMA }) || {} : {};
  if (typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error('笔记 frontmatter 格式无效');
  const body = block ? source.slice(block[0].length) : source;
  const title = typeof metadata.title === 'string' && metadata.title.trim() ? metadata.title.trim() : path.basename(id, '.md');
  const tags = Array.isArray(metadata.tags) ? metadata.tags.filter((tag) => typeof tag === 'string') : typeof metadata.tags === 'string' ? metadata.tags.split(',').map((tag) => tag.trim()) : [];
  return {
    id, title, body,
    description: typeof metadata.description === 'string' ? metadata.description : '',
    category: typeof metadata.category === 'string' ? metadata.category : '',
    tags,
    hasLocalImages: /!\[\[[^\]]+\]\]|!\[[^\]]*\]\((?!https?:\/\/|\/)[^)]+\)/i.test(body),
    hasInternalLinks: /(?<!!)\[\[[^\]]+\]\]/.test(body),
  };
}
