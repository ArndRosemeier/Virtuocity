import { describe, expect, it } from 'vitest';
import type { Skill } from '@virtuocity/core';
import {
  ConformanceFailure,
  conformanceSuite,
  conformanceTarget,
  implement,
  textContent,
} from '@virtuocity/core';
import {
  WILDCARD_OPTIONS_KIND,
  wildcardContract,
  wildcardOptionSchema,
  wildcardOptionsContent,
  wildcardRollSchema,
} from './index';

describe('contract-wildcard schemas and content', () => {
  it('validates wildcard options and rolls', () => {
    const option = wildcardOptionSchema.parse({
      angle: 'Unexpected ally',
      reply: 'A familiar voice calls from the alley.',
    });
    expect(option.angle).toBe('Unexpected ally');
    expect(() => wildcardOptionSchema.parse({ angle: '', reply: 'hi' })).toThrow();
    expect(() => wildcardRollSchema.parse({ options: [], chosen: 0 })).toThrow();
    expect(() => wildcardRollSchema.parse({ options: [option], chosen: -1 })).toThrow();
  });

  it('builds wildcard-options content with a readable plain-text fallback', () => {
    const roll = wildcardRollSchema.parse({
      options: [
        { angle: 'Calm', reply: 'The rain eases.' },
        { angle: 'Sudden', reply: 'A bell rings three times.' },
      ],
      chosen: 1,
    });
    const content = wildcardOptionsContent(roll);
    expect(content.kind).toBe(WILDCARD_OPTIONS_KIND);
    expect(content.data).toEqual(roll);
    expect(content.text).toContain('Picked #2 of 2');
    expect(content.text).toContain('1. Calm: The rain eases.');
    expect(content.text).toContain('2. [Picked] Sudden: A bell rings three times.');
  });
});

describe('wildcardContract conformance', () => {
  it('defines wildcard@1.0 with its output kind', () => {
    expect(wildcardContract.id).toBe('wildcard@1.0');
    expect(wildcardContract.outputs).toContain(WILDCARD_OPTIONS_KIND);
  });

  it('passes for a valid implementation', async () => {
    const valid: Skill = {
      id: 'valid-wildcard',
      name: 'Valid Wildcard',
      backing: 'code',
      implements: [
        implement(wildcardContract, {
          roll: () =>
            Promise.resolve({
              options: [
                { angle: 'Left', reply: 'Take the left corridor.' },
                { angle: 'Right', reply: 'Take the right corridor.' },
              ],
              chosen: 1,
              parts: [textContent('Take the right corridor.')],
            }),
        }),
      ],
    };
    const target = conformanceTarget(wildcardContract, { skills: [valid] });
    for (const testCase of conformanceSuite(wildcardContract)) {
      await testCase.run(target);
    }
  });

  it('fails when chosen index is out of range', async () => {
    const bad: Skill = {
      id: 'bad-wildcard',
      name: 'Bad Wildcard',
      backing: 'code',
      implements: [
        implement(wildcardContract, {
          roll: () =>
            Promise.resolve({
              options: [{ angle: 'Only', reply: 'One choice.' }],
              chosen: 2,
              parts: [textContent('One choice.')],
            }),
        }),
      ],
    };
    const target = conformanceTarget(wildcardContract, { skills: [bad] });
    const [testCase] = conformanceSuite(wildcardContract);
    expect(testCase).toBeDefined();
    if (!testCase) return;
    await expect(testCase.run(target)).rejects.toThrow(ConformanceFailure);
  });
});
