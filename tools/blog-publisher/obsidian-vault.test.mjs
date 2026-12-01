import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { listVaultNotes, readVaultNote } from './obsidian-vault.mjs';

test('lists and imports vault Markdown without changing source', async () => {
  const vault = await mkdtemp(path.join(os.tmpdir(), 'publisher-vault-'));
  try {
    await mkdir(path.join(vault, 'Research'));
    await mkdir(path.join(vault, '.obsidian'));
    const source = '---\ntitle: A Paper Note\ntags: [systems, compilers]\ndescription: An abstract\n---\n# Notes\n\nA thought.\n';
    await writeFile(path.join(vault, 'Research', 'paper.md'), source);
    await writeFile(path.join(vault, '.obsidian', 'hidden.md'), 'hidden');
    await writeFile(path.join(vault, 'other.txt'), 'other');

    const list = await listVaultNotes(vault, 'paper');
    assert.equal(list.total, 1);
    assert.equal(list.notes[0].id, 'Research/paper.md');
    const note = await readVaultNote(vault, list.notes[0].id);
    assert.equal(note.title, 'A Paper Note');
    assert.deepEqual(note.tags, ['systems', 'compilers']);
    assert.equal(note.body, '# Notes\n\nA thought.\n');
    assert.equal(note.hasLocalImages, false);
    assert.equal(note.hasInternalLinks, false);
    assert.equal((await listVaultNotes(vault)).total, 1);
  } finally {
    await rm(vault, { recursive: true, force: true });
  }
});

test('flags Obsidian-only links and local images for review', async () => {
  const vault = await mkdtemp(path.join(os.tmpdir(), 'publisher-vault-'));
  try {
    await writeFile(path.join(vault, 'draft.md'), '![[plot.png]]\n\nSee [[other note]].\n');
    const note = await readVaultNote(vault, 'draft.md');
    assert.equal(note.hasLocalImages, true);
    assert.equal(note.hasInternalLinks, true);
  } finally {
    await rm(vault, { recursive: true, force: true });
  }
});

test('rejects traversal and symlinks outside the vault', async () => {
  const vault = await mkdtemp(path.join(os.tmpdir(), 'publisher-vault-'));
  const outside = await mkdtemp(path.join(os.tmpdir(), 'publisher-outside-'));
  try {
    await writeFile(path.join(outside, 'private.md'), 'private');
    await symlink(path.join(outside, 'private.md'), path.join(vault, 'linked.md'));
    await assert.rejects(readVaultNote(vault, '../private.md'), /路径无效/);
    await assert.rejects(readVaultNote(vault, 'linked.md'), /库外/);
    assert.equal((await listVaultNotes(vault)).total, 0);
  } finally {
    await rm(vault, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});
