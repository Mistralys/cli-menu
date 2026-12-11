import { runCheckboxPrompt } from '../prompts/checkbox-prompt.js';
import type { SetupComponent } from '../types.js';

/**
 * Interactive TUI checkbox selector for setup wizard components.
 *
 * Thin adapter over {@link runCheckboxPrompt}: pre-detected components (where
 * `detect()` returns `true`) are pre-checked and tagged `(done)`. Returns the
 * selected component IDs on `Enter`, or `null` when the user presses `q` to
 * cancel. In non-TTY environments it returns `null` immediately.
 *
 * @param components - Setup wizard components to display.
 * @returns Selected component IDs, or `null` on cancel.
 */
export function runCheckboxMenu(components: SetupComponent[]): Promise<string[] | null> {
  return runCheckboxPrompt({
    title: 'Select components to set up:',
    items: components.map((c) => {
      const detected = c.detect();
      return {
        id: c.id,
        label: c.label,
        desc: c.desc,
        checked: detected,
        tag: detected ? '(done)' : undefined,
      };
    }),
  });
}
