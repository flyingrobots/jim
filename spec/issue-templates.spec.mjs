import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const DIRECTORY = new URL('../.github/ISSUE_TEMPLATE/', import.meta.url);
const MINIMUM_NAME_LENGTH = 4;
const templates = readdirSync(DIRECTORY).filter((file) => file.endsWith('.md')).map((file) => {
  const text = readFileSync(new URL(file, DIRECTORY), 'utf8');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
  const field = (name) => new RegExp(`^${name}:\\s*(.*)$`, 'm').exec(front)?.[1]?.trim() ?? '';
  return {
    file,
    name: field('name'),
    labels: field('labels').split(',').map((label) => label.trim()).filter(Boolean),
    type: /^\.type:\s*(\S+)/m.exec(text)?.[1] ?? '',
  };
});

// #528: each template shows in the chooser under a distinct, long enough name.
test('issue template names are distinct and long enough for the chooser', () => {
  assert.ok(templates.length > 0);
  for (const { file, name } of templates) assert.ok(name.length >= MINIMUM_NAME_LENGTH, `${file}: ${name}`);
  assert.equal(new Set(templates.map(({ name }) => name)).size, templates.length);
});

// #528: a template's type label is its Taskalisk `.type`, so labels tell types apart.
test('each issue template carries the inbox label and the label of its Taskalisk type', () => {
  for (const { file, labels, type } of templates) {
    assert.ok(type.length > 0, file);
    assert.deepEqual(labels, ['lane:inbox', `type:${type}`], file);
  }
});
