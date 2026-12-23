import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCommentary } from '../services/linkedin.js';

test('reserved characters are escaped so LinkedIn cannot truncate the post', () => {
  assert.equal(toCommentary('Solved it (O(n)) with a_b'), 'Solved it \\(O\\(n\\)\\) with a\\_b');
  assert.equal(toCommentary('[x] {y} <z> @me | ~ * \\'), '\\[x\\] \\{y\\} \\<z\\> \\@me \\| \\~ \\* \\\\');
  assert.equal(toCommentary('plain text, no markup.'), 'plain text, no markup.');
  assert.equal(toCommentary('line one\n\nline two'), 'line one\n\nline two');
});

test('real hashtags become hashtag elements; numbers and mid-word # stay plain text', () => {
  assert.equal(toCommentary('#DSA #Day1'), '{hashtag|\\#|DSA} {hashtag|\\#|Day1}');
  assert.equal(toCommentary('Solved it #leetcode.'), 'Solved it {hashtag|\\#|leetcode}.');
  assert.equal(toCommentary('Day #1: C# and a#b'), 'Day \\#1: C\\# and a\\#b');
  assert.equal(toCommentary('#python_tips (fast)'), '{hashtag|\\#|python\\_tips} \\(fast\\)');
  assert.equal(toCommentary('#café'), '{hashtag|\\#|café}');
  assert.equal(toCommentary('# alone'), '\\# alone');
});
