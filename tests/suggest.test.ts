import { describe, it, expect } from 'vitest';
import { suggestSimilar } from '../src/suggest.js';

describe('suggestSimilar()', () => {
  const names = ['build', 'test', 'setup', 'release-check', 'help'];

  it('suggests a name one typo away', () => {
    expect(suggestSimilar('biuld', names)).toEqual(['build']);
    expect(suggestSimilar('tset', names)).toEqual(['test']);
  });

  it('suggests a name for a dropped or extra letter', () => {
    expect(suggestSimilar('buld', names)).toEqual(['build']);
    expect(suggestSimilar('buildd', names)).toEqual(['build']);
  });

  it('suggests names the input is a prefix of', () => {
    expect(suggestSimilar('rel', names)).toEqual(['release-check']);
  });

  it('ignores case and returns the candidate as written', () => {
    expect(suggestSimilar('BUILD', ['Build'])).toEqual([]); // exact match, ignoring case
    expect(suggestSimilar('BIULD', ['Build'])).toEqual(['Build']);
  });

  it('never suggests an exact match', () => {
    expect(suggestSimilar('build', names)).toEqual([]);
  });

  it('returns nothing when nothing is close', () => {
    expect(suggestSimilar('deploy', names)).toEqual([]);
  });

  it('returns nothing for an empty input', () => {
    expect(suggestSimilar('', names)).toEqual([]);
  });

  it('orders by distance, then by candidate order, and caps the list at three', () => {
    const result = suggestSimilar('ab', ['ac', 'ad', 'ae', 'af', 'ab1']);
    expect(result).toHaveLength(3);
    expect(result[0]).toBe('ab1'); // prefix match: distance 0 sorts first
  });

  it('deduplicates candidates', () => {
    expect(suggestSimilar('biuld', ['build', 'build'])).toEqual(['build']);
  });
});
