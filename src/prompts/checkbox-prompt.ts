import { C } from '../colors.js';
import { enterRawMode, isRawModeSupported, restoreTerminal } from '../raw-mode.js';

/** A single selectable entry of a checkbox prompt. */
export interface CheckboxPromptItem {
  /** Stable identifier returned in the result when the item is checked. */
  id: string;
  /** Display label. */
  label: string;
  /** Optional description rendered below the label. */
  desc?: string;
  /** Whether the item starts (and currently is) checked. */
  checked: boolean;
  /** Optional dimmed suffix rendered after the label, e.g. `(done)`. */
  tag?: string;
}

/** Options for {@link runCheckboxPrompt}. */
export interface CheckboxPromptOptions {
  /** Heading shown above the list. */
  title: string;
  /** Items to display; their `checked` flags are the initial selection. */
  items: readonly CheckboxPromptItem[];
  /** Optional key-binding hint line. Defaults to the standard binding summary. */
  instructions?: string;
}

/** Mutable-by-replacement state of a checkbox prompt. */
export interface CheckboxPromptState {
  /** Index of the highlighted item. */
  cursor: number;
  /** Checked flags, parallel to the items. */
  checked: readonly boolean[];
}

/** Outcome of feeding one key to {@link reduceCheckboxInput}. */
export interface CheckboxPromptReduction {
  /** The next state (the same object when nothing changed). */
  state: CheckboxPromptState;
  /** `confirm` on Enter, `cancel` on `q`, otherwise `continue`. */
  action: 'continue' | 'confirm' | 'cancel';
}

/** Key input as delivered by the readline `keypress` event. */
export interface CheckboxPromptInput {
  /** The typed character, if any. */
  str?: string;
  /** The key name, e.g. `up`, `down`, `return`. */
  name?: string;
}

const DEFAULT_INSTRUCTIONS =
  '↑/↓  j/k navigate · Space toggle · a toggle all · Enter confirm · q cancel';

/** ANSI: move cursor up N lines then erase to end of screen. */
const erasePrevious = (n: number): string => `\x1b[${n}A\x1b[0J`;

/**
 * Pure reducer: applies one key press to the prompt state.
 *
 * - `↑` / `k` — cursor up (clamped)
 * - `↓` / `j` — cursor down (clamped)
 * - `Space` — toggle the current item
 * - `a` — check all, or uncheck all when everything is already checked
 * - `Enter` — action `confirm`
 * - `q` — action `cancel`
 */
export function reduceCheckboxInput(
  state: CheckboxPromptState,
  input: CheckboxPromptInput,
): CheckboxPromptReduction {
  const ch = input.str ?? '';
  const name = input.name ?? '';
  const last = Math.max(0, state.checked.length - 1);

  if (name === 'up' || ch === 'k') {
    return { state: { ...state, cursor: Math.max(0, state.cursor - 1) }, action: 'continue' };
  }
  if (name === 'down' || ch === 'j') {
    return { state: { ...state, cursor: Math.min(last, state.cursor + 1) }, action: 'continue' };
  }
  if (ch === ' ') {
    const checked = state.checked.map((v, i) => (i === state.cursor ? !v : v));
    return { state: { ...state, checked }, action: 'continue' };
  }
  if (ch === 'a') {
    const next = !state.checked.every(Boolean);
    return { state: { ...state, checked: state.checked.map(() => next) }, action: 'continue' };
  }
  if (name === 'return') {
    return { state, action: 'confirm' };
  }
  if (ch === 'q') {
    return { state, action: 'cancel' };
  }
  return { state, action: 'continue' };
}

/** Pure renderer: builds the lines to print for the given state. */
export function buildCheckboxLines(
  state: CheckboxPromptState,
  options: CheckboxPromptOptions,
): string[] {
  const lines: string[] = [];
  lines.push(C.bold(`  ${options.title}`));
  lines.push(C.dim(`  ${options.instructions ?? DEFAULT_INSTRUCTIONS}`));
  lines.push('');

  options.items.forEach((item, i) => {
    const isActive = i === state.cursor;
    const box = state.checked[i] ? C.green('[x]') : '[ ]';
    const tag = item.tag ? C.dim(` ${item.tag}`) : '';
    const rawLabel = `${item.label}${tag}`;
    const label = isActive ? C.bold(rawLabel) : rawLabel;
    const pointer = isActive ? C.cyan('▶') : ' ';
    lines.push(`  ${pointer} ${box} ${label}`);
    if (item.desc) {
      lines.push(`        ${C.dim(item.desc)}`);
    }
  });

  return lines;
}

/**
 * Interactive TUI checkbox selector.
 *
 * Resolves with the checked item IDs in item order on `Enter` (`[]` when none
 * are checked), or `null` when the user cancels with `q`. Returns `null`
 * immediately in a non-TTY environment and `[]` when there are no items.
 *
 * A `SIGINT` handler is registered for the duration of the interaction and
 * removed when the prompt resolves.
 */
export function runCheckboxPrompt(options: CheckboxPromptOptions): Promise<string[] | null> {
  if (!isRawModeSupported()) {
    return Promise.resolve(null);
  }

  if (options.items.length === 0) {
    return Promise.resolve([]);
  }

  let state: CheckboxPromptState = {
    cursor: 0,
    checked: options.items.map((item) => item.checked),
  };
  let lineCount = 0;

  const draw = (): void => {
    if (lineCount > 0) {
      process.stdout.write(erasePrevious(lineCount));
    }
    const lines = buildCheckboxLines(state, options);
    process.stdout.write(lines.join('\n') + '\n');
    lineCount = lines.length;
  };

  return new Promise<string[] | null>((resolve) => {
    enterRawMode();
    draw();

    const sigintHandler = (): void => {
      process.off('SIGINT', sigintHandler);
      restoreTerminal();
      process.kill(process.pid, 'SIGINT');
    };
    process.on('SIGINT', sigintHandler);

    const cleanup = (result: string[] | null): void => {
      process.off('SIGINT', sigintHandler);
      restoreTerminal();
      resolve(result);
    };

    const onKeypress = (
      str: string | undefined,
      key: { name?: string } | undefined,
    ): void => {
      const result = reduceCheckboxInput(state, { str, name: key?.name });
      state = result.state;

      if (result.action === 'confirm') {
        cleanup(options.items.filter((_, i) => state.checked[i]).map((item) => item.id));
      } else if (result.action === 'cancel') {
        cleanup(null);
      } else {
        draw();
      }
    };

    process.stdin.on('keypress', onKeypress as Parameters<typeof process.stdin.on>[1]);
  });
}
