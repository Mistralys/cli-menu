import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  buildCheckboxLines,
  reduceCheckboxInput,
  runCheckboxPrompt,
  type CheckboxPromptItem,
  type CheckboxPromptOptions,
  type CheckboxPromptState,
} from '../../src/prompts/checkbox-prompt.js';
import * as rawMode from '../../src/raw-mode.js';

const item = (id: string, extra: Partial<CheckboxPromptItem> = {}): CheckboxPromptItem => ({
  id,
  label: id.toUpperCase(),
  checked: false,
  ...extra,
});

const strip = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, '');

describe('reduceCheckboxInput()', () => {
  const base: CheckboxPromptState = { cursor: 0, checked: [false, false] };

  it('moves down and up with arrows and j/k, clamped at the bounds', () => {
    expect(reduceCheckboxInput(base, { name: 'up' }).state.cursor).toBe(0);
    const down = reduceCheckboxInput(base, { name: 'down' }).state;
    expect(down.cursor).toBe(1);
    expect(reduceCheckboxInput(down, { str: 'j' }).state.cursor).toBe(1);
    expect(reduceCheckboxInput(down, { str: 'k' }).state.cursor).toBe(0);
  });

  it('toggles the current item with Space, and back', () => {
    const on = reduceCheckboxInput(base, { str: ' ' }).state;
    expect(on.checked).toEqual([true, false]);
    expect(reduceCheckboxInput(on, { str: ' ' }).state.checked).toEqual([false, false]);
  });

  it('a checks all, then unchecks all', () => {
    const all = reduceCheckboxInput(base, { str: 'a' }).state;
    expect(all.checked).toEqual([true, true]);
    expect(reduceCheckboxInput(all, { str: 'a' }).state.checked).toEqual([false, false]);
  });

  it('a checks all when only some are checked', () => {
    const s = { cursor: 0, checked: [true, false] };
    expect(reduceCheckboxInput(s, { str: 'a' }).state.checked).toEqual([true, true]);
  });

  it('returns confirm on Enter, cancel on q, continue otherwise', () => {
    expect(reduceCheckboxInput(base, { name: 'return' }).action).toBe('confirm');
    expect(reduceCheckboxInput(base, { str: 'q' }).action).toBe('cancel');
    expect(reduceCheckboxInput(base, { str: 'x' }).action).toBe('continue');
  });

  it('does not mutate the input state', () => {
    reduceCheckboxInput(base, { str: ' ' });
    expect(base).toEqual({ cursor: 0, checked: [false, false] });
  });
});

describe('buildCheckboxLines()', () => {
  const options: CheckboxPromptOptions = {
    title: 'Pick parts',
    instructions: 'custom hint',
    items: [item('a', { desc: 'About A', tag: '(done)' }), item('b')],
  };

  it('renders title, instructions, boxes, pointer, tag and desc', () => {
    const lines = buildCheckboxLines({ cursor: 0, checked: [true, false] }, options).map(strip);
    expect(lines[0]).toBe('  Pick parts');
    expect(lines[1]).toBe('  custom hint');
    expect(lines[3]).toBe('  ▶ [x] A (done)');
    expect(lines[4]).toBe('        About A');
    expect(lines[5]).toBe('    [ ] B');
    expect(lines).toHaveLength(6);
  });

  it('falls back to the default instructions', () => {
    const lines = buildCheckboxLines(
      { cursor: 0, checked: [false] },
      { title: 'T', items: [item('a')] },
    ).map(strip);
    expect(lines[1]).toContain('Space toggle');
  });
});

describe('runCheckboxPrompt()', () => {
  let listener: ((str: string | undefined, key: { name?: string } | undefined) => void) | null;
  let offSpy: ReturnType<typeof vi.spyOn>;
  let onSpy: ReturnType<typeof vi.spyOn>;

  const fire = (str: string | undefined, name?: string): void => listener?.(str, { name });

  beforeEach(() => {
    listener = null;
    vi.spyOn(rawMode, 'isRawModeSupported').mockReturnValue(true);
    vi.spyOn(rawMode, 'enterRawMode').mockImplementation(() => {});
    vi.spyOn(rawMode, 'restoreTerminal').mockImplementation(() => {});
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    onSpy = vi.spyOn(process, 'on').mockImplementation(() => process);
    offSpy = vi.spyOn(process, 'off').mockImplementation(() => process);
    vi.spyOn(process, 'kill').mockImplementation(() => true);
    vi.spyOn(process.stdin, 'on').mockImplementation(
      (event: string | symbol, handler: (...args: unknown[]) => void) => {
        if (event === 'keypress') listener = handler as typeof listener;
        return process.stdin;
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns null in a non-TTY', async () => {
    vi.spyOn(rawMode, 'isRawModeSupported').mockReturnValue(false);
    await expect(runCheckboxPrompt({ title: 'T', items: [item('a')] })).resolves.toBeNull();
  });

  it('returns [] for no items', async () => {
    await expect(runCheckboxPrompt({ title: 'T', items: [] })).resolves.toEqual([]);
  });

  it('returns pre-checked ids in item order on Enter', async () => {
    const p = runCheckboxPrompt({
      title: 'T',
      items: [item('a', { checked: true }), item('b'), item('c', { checked: true })],
    });
    fire(undefined, 'return');
    await expect(p).resolves.toEqual(['a', 'c']);
  });

  it('returns [] when nothing is checked', async () => {
    const p = runCheckboxPrompt({ title: 'T', items: [item('a'), item('b')] });
    fire(undefined, 'return');
    await expect(p).resolves.toEqual([]);
  });

  it('honours navigation, toggle and toggle-all', async () => {
    const p = runCheckboxPrompt({ title: 'T', items: [item('a'), item('b'), item('c')] });
    fire('j', 'j');
    fire(' ', 'space'); // b on
    fire('a', 'a'); // all on
    fire('a', 'a'); // all off
    fire(' ', 'space'); // b on
    fire(undefined, 'return');
    await expect(p).resolves.toEqual(['b']);
  });

  it('returns null on q', async () => {
    const p = runCheckboxPrompt({ title: 'T', items: [item('a', { checked: true })] });
    fire('q', 'q');
    await expect(p).resolves.toBeNull();
  });

  it('removes the SIGINT handler after Enter and after q', async () => {
    for (const finish of [() => fire(undefined, 'return'), () => fire('q', 'q')]) {
      onSpy.mockClear();
      offSpy.mockClear();
      const p = runCheckboxPrompt({ title: 'T', items: [item('a')] });
      const registered = onSpy.mock.calls.find((c) => c[0] === 'SIGINT')?.[1];
      expect(registered).toBeTypeOf('function');
      finish();
      await p;
      expect(offSpy).toHaveBeenCalledWith('SIGINT', registered);
    }
  });
});
