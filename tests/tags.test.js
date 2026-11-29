// Unit tests for src/tags.js (parsing, colors, null-prototype maps).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = { chrome: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'tags.js'), 'utf8') + '\nthis.GCT = GCT;', ctx);
const G = ctx.GCT;
// Values created inside the vm context have that realm's prototypes; normalize before deepEqual.
const P = (s) => JSON.parse(JSON.stringify(G.parse(s)));
const keys = (s) => P(s).tags.map((t) => t.key);

test('basic tags', () => {
  assert.equal(P('Practice #fencing #Kids').title, 'Practice');
  assert.deepEqual(keys('Practice #fencing #Kids'), ['fencing', 'kids']);
  assert.equal(P('Practice #fencing #Kids').tags[1].label, 'Kids');
});

test('not tags: numbers, mid-word #, single Latin letter', () => {
  for (const t of ['Seed #1', 'C# meetup', 'foo#bar', '#2024-25', 'Visit Apt #2B', 'Lane #4A', 'Court #B']) {
    assert.deepEqual(keys(t), [], t);
    assert.equal(P(t).title, t, t);
  }
});

test('letter-first alphanumerics and single CJK characters are tags', () => {
  assert.deepEqual(keys('Gate #A12'), ['a12']);
  assert.deepEqual(keys('稽古 #剣'), ['剣']);
  assert.deepEqual(keys('Tag ＃練習'), ['練習']);
});

test('punctuation and spacing', () => {
  assert.equal(P('Practice #fencing.').title, 'Practice.');
  assert.equal(P('A #x1 B  C').title, 'A B  C'); // other double spaces preserved
  assert.equal(P('#fencing').title, '');
  assert.deepEqual(keys('Lesson #tag-'), ['tag']);
  assert.deepEqual(keys('(#swim)'), []); // must follow whitespace or start
});

test('dedupe case-insensitively, keep first label', () => {
  assert.deepEqual(P('#Swim #swim x').tags, [{ key: 'swim', label: 'Swim' }]);
});

test('unicode: combining marks and NFC', () => {
  assert.equal(P('Class #हिंदी').tags[0].label, 'हिंदी');
  assert.equal(P('Class #हिंदी').title, 'Class');
  assert.equal(P('x #café').tags[0].key, 'café');
  assert.equal(P('x #café').tags[0].key, 'café');
});

test('prototype-ish names are ordinary keys', () => {
  assert.deepEqual(keys('#constructor #__proto__'), ['constructor']); // "__proto__" starts with "_", not a letter
  const d = G.dict({ constructor: { label: 'constructor' } });
  assert.ok(Object.hasOwn(d, 'constructor'));
  assert.equal(G.colorFor('constructor', G.dict()), G.defaultColor('constructor'));
});

test('cleanName matches the parser (used to filter legacy saved tags)', () => {
  for (const n of ['2b', 'b', 'é', '1', '-x', 'a b', 'a.b']) assert.equal(G.cleanName(n), null, n);
  for (const n of ['ab', '家', 'a12', 'x-y']) assert.equal(G.cleanName(n), n, n);
});

test('hasTag agrees with parse', () => {
  for (const t of ['a #bc', 'Apt #2B', '#x', 'nothing', '＃練習']) {
    assert.equal(G.hasTag(t), P(t).tags.length > 0, t);
  }
});

test('textColorFor picks the higher-contrast text color', () => {
  assert.equal(G.textColorFor('#ffffff'), '#202124');
  assert.equal(G.textColorFor('#000000'), '#ffffff');
  assert.equal(G.textColorFor('#1a73e8'), '#ffffff');
  assert.equal(G.textColorFor('#f9ab00'), '#202124');
});

test('isHex rejects anything that could escape a CSS value', () => {
  assert.ok(G.isHex('#a1B2c3'));
  for (const bad of ['red', '#fff', '#12345g', '#123456;x', 'url(x)']) assert.ok(!G.isHex(bad), bad);
});
