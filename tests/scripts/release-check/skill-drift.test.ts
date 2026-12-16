import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { usageText } from '../../../scripts/lib/release-check/args.js';
import { CHECKS } from '../../../scripts/lib/release-check/checks/index.js';

/**
 * Static drift guard: the release-check skill and the api-surface manifest must
 * keep naming the tool's real flags, check ids and exit codes. The scan is
 * one-directional for the skill (skill -> tool) because the skill defers to
 * `--help` for the full flag list; `api-surface.md` is held to the full set.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SKILL_FILE = '.claude/skills/release-check/SKILL.md';
const API_SURFACE_FILE = 'docs/agents/project-manifest/api-surface.md';

const TOOL_COMMAND = 'node scripts/release-check.js';
const FLAG_PATTERN = /(?<![\w-])--[a-z][a-z-]*/g;

function read(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8');
}

/** Flags named by `usageText()`: the first token of each option line. */
function usageFlags(): string[] {
  return usageText()
    .split('\n')
    .map((line) => /^ {2}(--[a-z][a-z-]*)/.exec(line)?.[1])
    .filter((f): f is string => f !== undefined);
}

/** Exit codes listed in the "Exit codes:" block of `usageText()`. */
function usageExitCodes(): string[] {
  const lines = usageText().split('\n');
  const start = lines.indexOf('Exit codes:');
  const codes: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const m = /^ {2}(\d) {2}/.exec(line);
    if (!m) break;
    codes.push(m[1]);
  }
  return codes;
}

function flagsIn(text: string): string[] {
  return text.match(FLAG_PATTERN) ?? [];
}

/** Tool-flag tokens of the skill: code spans, fenced lines and bare prose. */
function skillFlagTokens(doc: string): string[] {
  const tokens: string[] = [];
  let inFence = false;
  for (const line of doc.split('\n')) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      const t = line.trim();
      if (t.startsWith('--') || t.startsWith(TOOL_COMMAND)) tokens.push(...flagsIn(t));
      continue;
    }
    for (const m of line.matchAll(/`([^`]+)`/g)) {
      const span = m[1].trim();
      if (span.startsWith('--') || span.startsWith(TOOL_COMMAND)) tokens.push(...flagsIn(span));
    }
    tokens.push(...flagsIn(line.replace(/`[^`]*`/g, ' ')));
  }
  return tokens;
}

function checkSkillFlags(doc: string): string[] {
  const known = new Set(usageFlags());
  const bad = [...new Set(skillFlagTokens(doc))].filter((f) => !known.has(f));
  return bad.map((f) => `${SKILL_FILE} names unknown flag ${f}; usageText() has no such flag`);
}

function checkSkillHeadings(doc: string): string[] {
  const headings = new Set([...doc.matchAll(/^### ([A-Z]\d+)\./gm)].map((m) => m[1]));
  const steps = new Set(CHECKS.map((c) => c.step));
  const errors: string[] = [];
  for (const h of headings) {
    if (h !== 'M5' && !steps.has(h)) errors.push(`${SKILL_FILE} has heading ${h} but CHECKS has no such step`);
  }
  for (const s of steps) {
    if (!headings.has(s)) errors.push(`${SKILL_FILE} lacks a "### ${s}." heading for CHECKS step ${s}`);
  }
  return errors;
}

function checkSkillIds(doc: string): string[] {
  const ids = new Set(CHECKS.map((c) => c.id));
  const found = new Set([...doc.matchAll(/`([SRM]\d\.[a-z]+)`/g)].map((m) => m[1]));
  return [...found].filter((id) => !ids.has(id)).map((id) => `${SKILL_FILE} names check id ${id}; CHECKS has no such id`);
}

function checkSkillExitCodes(doc: string): string[] {
  const bullet = doc.split('\n').find((l) => l.startsWith('- **Exit codes.**'));
  if (bullet === undefined) return [`${SKILL_FILE} has no "Exit codes" bullet`];
  const skill = [...new Set([...bullet.matchAll(/`(\d)`/g)].map((m) => m[1]))].sort();
  const tool = [...usageExitCodes()].sort();
  const errors: string[] = [];
  for (const c of skill) if (!tool.includes(c)) errors.push(`${SKILL_FILE} lists exit code ${c}; usageText() does not`);
  for (const c of tool) if (!skill.includes(c)) errors.push(`${SKILL_FILE} omits exit code ${c} listed by usageText()`);
  return errors;
}

function checkApiSurfaceFlags(doc: string): string[] {
  const section = /^## Release-check tooling[^\n]*\n([\s\S]*?)(?=^## )/m.exec(doc)?.[1] ?? '';
  const line = section.split('\n').find((l) => l.startsWith('Flags:'));
  if (line === undefined) return [`${API_SURFACE_FILE} has no "Flags:" line in the release-check section`];
  const segment = line.slice('Flags:'.length).split(/\.\s/)[0];
  const listed = segment.split(',').map((item) => /--[a-z][a-z-]*/.exec(item)?.[0]).filter((f): f is string => f !== undefined);
  const tool = usageFlags();
  const errors: string[] = [];
  for (const f of listed) if (!tool.includes(f)) errors.push(`${API_SURFACE_FILE} lists flag ${f}; usageText() has no such flag`);
  for (const f of tool) if (!listed.includes(f)) errors.push(`${API_SURFACE_FILE} omits flag ${f} named by usageText()`);
  return errors;
}

describe('release-check skill drift', () => {
  const skill = read(SKILL_FILE);
  const apiSurface = read(API_SURFACE_FILE);

  it('parses the usage text', () => {
    expect(usageFlags()).toContain('--json');
    expect(usageFlags()).toContain('--help');
    expect(usageExitCodes()).toEqual(['0', '1', '2', '3']);
  });

  describe('current documents', () => {
    it('SKILL.md names only flags of the tool', () => expect(checkSkillFlags(skill)).toEqual([]));
    it('SKILL.md headings match CHECKS steps (M5 exempt)', () => expect(checkSkillHeadings(skill)).toEqual([]));
    it('SKILL.md dotted check ids exist in CHECKS', () => expect(checkSkillIds(skill)).toEqual([]));
    it('SKILL.md exit codes equal usageText() exit codes', () => expect(checkSkillExitCodes(skill)).toEqual([]));
    it('api-surface.md Flags line equals the usageText() flag set', () => expect(checkApiSurfaceFlags(apiSurface)).toEqual([]));
    it('scans the foreign flags of the skill without reporting them', () => {
      for (const f of ['--dry-run', '--omit', '--audit-level', '--write-tree']) expect(skill).toContain(f);
    });
  });

  describe('flag assertion (negative cases)', () => {
    it('fails an unknown flag in a bare span', () => {
      const errors = checkSkillFlags(`${skill}\nUse \`--bogus\` here.\n`);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain('--bogus');
      expect(errors[0]).toContain(SKILL_FILE);
    });
    it('fails an unknown flag in a node scripts/release-check.js span', () => {
      const errors = checkSkillFlags(`${skill}\nRun \`node scripts/release-check.js --bogus\`.\n`);
      expect(errors.join('\n')).toContain('--bogus');
    });
    it('fails an unknown flag on a fenced line', () => {
      const errors = checkSkillFlags(`${skill}\n\`\`\`bash\nnode scripts/release-check.js --bogus\n\`\`\`\n`);
      expect(errors.join('\n')).toContain('--bogus');
    });
    it('fails an unknown flag outside code spans', () => {
      expect(checkSkillFlags(`${skill}\nPlain prose with --bogus in it.\n`).join('\n')).toContain('--bogus');
    });
    it('ignores an unknown flag in a foreign command span', () => {
      expect(checkSkillFlags(`${skill}\nRun \`npm pack --bogus\`.\n`)).toEqual([]);
    });
  });

  describe('heading assertion (negative cases)', () => {
    it('fails a heading without a CHECKS step', () => {
      const errors = checkSkillHeadings(`${skill}\n### S9. Imaginary\n`);
      expect(errors.join('\n')).toContain('S9');
      expect(errors.join('\n')).toContain(SKILL_FILE);
    });
    it('fails a CHECKS step whose heading is gone', () => {
      const errors = checkSkillHeadings(skill.replace('### S2.', '### X2.'));
      expect(errors.join('\n')).toContain('S2');
    });
    it('exempts M5', () => {
      expect(checkSkillHeadings(skill)).toEqual([]);
      expect(skill).toMatch(/^### M5\./m);
    });
    it('covers every CHECKS step', () => {
      for (const step of new Set(CHECKS.map((c) => c.step))) expect(skill).toMatch(new RegExp(`^### ${step}\\.`, 'm'));
    });
  });

  describe('dotted id assertion (negative cases)', () => {
    it('fails a drifted check id', () => {
      const errors = checkSkillIds(`${skill}\nSee \`M3.bogus\`.\n`);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain('M3.bogus');
      expect(errors[0]).toContain(SKILL_FILE);
    });
  });

  describe('exit code assertion (negative cases)', () => {
    it('fails an extra exit code', () => {
      const altered = skill.replace('- **Exit codes.** `0`', '- **Exit codes.** `0` (also `7`)');
      const errors = checkSkillExitCodes(altered);
      expect(errors.join('\n')).toContain('7');
      expect(errors.join('\n')).toContain(SKILL_FILE);
    });
    it('fails a missing exit code', () => {
      const errors = checkSkillExitCodes(skill.replace(/(- \*\*Exit codes\.\*\*[^\n]*)`3`/, '$1'));
      expect(errors.join('\n')).toContain('3');
    });
  });

  describe('api-surface assertion (negative cases)', () => {
    it('fails a flag the tool does not have', () => {
      const errors = checkApiSurfaceFlags(apiSurface.replace('`--verbose`,', '`--verbose`, `--bogus`,'));
      expect(errors.join('\n')).toContain('--bogus');
      expect(errors.join('\n')).toContain(API_SURFACE_FILE);
    });
    it('fails a flag missing from the list', () => {
      const errors = checkApiSurfaceFlags(apiSurface.replace('`--verbose`, ', ''));
      expect(errors.join('\n')).toContain('--verbose');
    });
  });
});
