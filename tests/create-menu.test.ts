import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createMenu } from '../src/create-menu.js';
import * as helpModule from '../src/help.js';
import * as menuModule from '../src/menu/index.js';
import * as setupModule from '../src/setup/index.js';
import { PreflightError } from '../src/preflight.js';
import type { Command, MenuConfig, SetupComponent } from '../src/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCommand(
  overrides: Partial<Command> & Pick<Command, 'id' | 'key' | 'label'>,
): Command {
  return {
    category: 'Test',
    description: 'Test command',
    run: () => {},
    ...overrides,
  };
}

function makeConfig(overrides: Partial<MenuConfig> = {}): MenuConfig {
  return {
    name: 'Test Menu',
    banner: ['=== TEST ==='],
    version: '1.0.0',
    workspaceRoot: '/tmp/test',
    commands: [
      makeCommand({ id: 'build', key: 'b', label: 'Build' }),
      makeCommand({ id: 'test', key: 't', label: 'Test' }),
    ],
    ...overrides,
  };
}

function makeSetupComponent(id: string): SetupComponent {
  return {
    id,
    label: id,
    desc: `Setup ${id}`,
    detect: () => false,
    run: () => true,
    validate: () => true,
  };
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('createMenu()', () => {
  beforeEach(() => {
    vi.spyOn(helpModule, 'printHelp').mockImplementation(() => {});
    vi.spyOn(menuModule, 'showInteractiveMenu').mockResolvedValue();
    vi.spyOn(setupModule, 'runSetup').mockResolvedValue(0);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // -------------------------------------------------------------------------
  // Construction — Command.key validation (S5)
  // -------------------------------------------------------------------------

  describe('Command.key validation (S5)', () => {
    it('throws when a Command.key is longer than one character', () => {
      const config = makeConfig({
        commands: [makeCommand({ id: 'bad', key: 'ab', label: 'Bad' })],
      });
      expect(() => createMenu(config)).toThrow(/Command "bad".*"ab".*2 characters/);
    });

    it('throws when a Command.key is empty string', () => {
      const config = makeConfig({
        commands: [makeCommand({ id: 'bad', key: '', label: 'Bad' })],
      });
      expect(() => createMenu(config)).toThrow(/Command "bad".*0 characters/);
    });

    it('does not throw when all Command.key values are exactly one character', () => {
      const config = makeConfig({
        commands: [
          makeCommand({ id: 'a', key: 'a', label: 'A' }),
          makeCommand({ id: 'b', key: 'b', label: 'B' }),
        ],
      });
      expect(() => createMenu(config)).not.toThrow();
    });

    it('does not throw when Command.key is null', () => {
      const config = makeConfig({
        commands: [makeCommand({ id: 'a', key: null, label: 'A' })],
      });
      expect(() => createMenu(config)).not.toThrow();
    });
  });

  // -------------------------------------------------------------------------
  // help dispatch
  // -------------------------------------------------------------------------

  describe('run([\'help\'])', () => {
    it('calls printHelp and returns 0', async () => {
      const menu = createMenu(makeConfig());
      const code = await menu.run(['help']);
      expect(helpModule.printHelp).toHaveBeenCalledOnce();
      expect(code).toBe(0);
    });

    it('does not launch the interactive menu when help is requested', async () => {
      const menu = createMenu(makeConfig());
      await menu.run(['help']);
      expect(menuModule.showInteractiveMenu).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Direct command dispatch
  // -------------------------------------------------------------------------

  describe('run([\'some-command\'])', () => {
    it('dispatches a known command and returns 0', async () => {
      const runSpy = vi.fn();
      const config = makeConfig({
        commands: [makeCommand({ id: 'build', key: 'b', label: 'Build', run: runSpy })],
      });
      const menu = createMenu(config);
      const code = await menu.run(['build']);
      expect(runSpy).toHaveBeenCalledWith([]);
      expect(code).toBe(0);
    });

    it('passes trailing flags to the command handler', async () => {
      const runSpy = vi.fn();
      const config = makeConfig({
        commands: [makeCommand({ id: 'build', key: 'b', label: 'Build', run: runSpy })],
      });
      const menu = createMenu(config);
      await menu.run(['build', '--watch', '--clean']);
      expect(runSpy).toHaveBeenCalledWith(['--watch', '--clean']);
    });

    it('awaits a Promise-returning command and returns 0', async () => {
      let resolveCmd!: () => void;
      const cmdPromise = new Promise<void>((res) => { resolveCmd = res; });
      const config = makeConfig({
        commands: [makeCommand({ id: 'async-build', key: 'a', label: 'Async', run: () => cmdPromise })],
      });
      const menu = createMenu(config);
      const runPromise = menu.run(['async-build']);
      resolveCmd();
      const code = await runPromise;
      expect(code).toBe(0);
    });

    it('dispatches hidden commands — hidden only affects the interactive menu', async () => {
      const runSpy = vi.fn();
      const config = makeConfig({
        commands: [makeCommand({ id: 'hidden-cmd', key: 'h', label: 'Hidden', hidden: true, run: runSpy })],
      });
      const menu = createMenu(config);
      const code = await menu.run(['hidden-cmd', '--x']);
      expect(runSpy).toHaveBeenCalledWith(['--x']);
      expect(code).toBe(0);
    });

    it('dispatches helpHidden commands', async () => {
      const runSpy = vi.fn();
      const config = makeConfig({
        commands: [makeCommand({ id: 'internal', key: null, label: 'Internal', helpHidden: true, run: runSpy })],
      });
      const code = await createMenu(config).run(['internal']);
      expect(runSpy).toHaveBeenCalledOnce();
      expect(code).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // Exit codes and errors of direct commands
  // -------------------------------------------------------------------------

  describe('direct command outcome', () => {
    function configWithRun(run: Command['run']): MenuConfig {
      return makeConfig({ commands: [makeCommand({ id: 'job', key: 'j', label: 'Job', run })] });
    }

    it('returns the integer a command returns', async () => {
      expect(await createMenu(configWithRun(() => 3)).run(['job'])).toBe(3);
    });

    it('returns the integer an async command resolves to', async () => {
      expect(await createMenu(configWithRun(async () => 4)).run(['job'])).toBe(4);
    });

    it('returns 0 when a command returns an explicit 0', async () => {
      expect(await createMenu(configWithRun(() => 0)).run(['job'])).toBe(0);
    });

    it('returns 1 when a command returns a non-integer number', async () => {
      expect(await createMenu(configWithRun(() => 1.5)).run(['job'])).toBe(1);
      expect(await createMenu(configWithRun(() => NaN)).run(['job'])).toBe(1);
    });

    it('returns 1 and writes the message to stderr when a command throws', async () => {
      const code = await createMenu(configWithRun(() => { throw new Error('boom'); })).run(['job']);
      expect(code).toBe(1);
      expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('boom'));
    });

    it('returns 1 when an async command rejects', async () => {
      const code = await createMenu(configWithRun(async () => { throw new Error('async boom'); })).run(['job']);
      expect(code).toBe(1);
      expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('async boom'));
    });

    describe('propagateCommandErrors: true', () => {
      function propagating(run: Command['run']): MenuConfig {
        return makeConfig({
          propagateCommandErrors: true,
          commands: [makeCommand({ id: 'job', key: 'j', label: 'Job', run })],
        });
      }

      it('rethrows a synchronous error unchanged and writes nothing to stderr', async () => {
        const error = new Error('boom');
        await expect(createMenu(propagating(() => { throw error; })).run(['job'])).rejects.toBe(error);
        expect(process.stderr.write).not.toHaveBeenCalled();
      });

      it('rethrows a rejection unchanged', async () => {
        const error = new Error('async boom');
        await expect(
          createMenu(propagating(async () => { throw error; })).run(['job']),
        ).rejects.toBe(error);
      });

      it('still returns exit codes for commands that succeed', async () => {
        expect(await createMenu(propagating(() => 3)).run(['job'])).toBe(3);
        expect(await createMenu(propagating(() => {})).run(['job'])).toBe(0);
      });
    });

    it('catches errors when propagateCommandErrors is explicitly false', async () => {
      const config = makeConfig({
        propagateCommandErrors: false,
        commands: [makeCommand({ id: 'job', key: 'j', label: 'Job', run: () => { throw new Error('x'); } })],
      });
      expect(await createMenu(config).run(['job'])).toBe(1);
    });

    it('reports a thrown non-Error value', async () => {
      const code = await createMenu(configWithRun(() => { throw 'plain string'; })).run(['job']);
      expect(code).toBe(1);
      expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('plain string'));
    });
  });

  // -------------------------------------------------------------------------
  // help forms: --help, -h, help <id>, --json, --version
  // -------------------------------------------------------------------------

  describe('help forms', () => {
    function stdoutText(): string {
      return vi.mocked(process.stdout.write).mock.calls.map((c) => String(c[0])).join('');
    }
    function stderrText(): string {
      return vi.mocked(process.stderr.write).mock.calls.map((c) => String(c[0])).join('');
    }

    it.each([['--help'], ['-h']])('%s with no command prints help and returns 0', async (flag) => {
      const code = await createMenu(makeConfig()).run([flag]);
      expect(helpModule.printHelp).toHaveBeenCalledOnce();
      expect(menuModule.showInteractiveMenu).not.toHaveBeenCalled();
      expect(code).toBe(0);
    });

    it('prints the bare version for --version and returns 0', async () => {
      const code = await createMenu(makeConfig({ version: () => '9.8.7' })).run(['--version']);
      expect(stdoutText()).toBe('9.8.7\n');
      expect(code).toBe(0);
    });

    it('prints command details for help <id>', async () => {
      const spy = vi.spyOn(helpModule, 'printCommandHelp').mockImplementation(() => {});
      const code = await createMenu(makeConfig()).run(['help', 'build']);
      expect(spy).toHaveBeenCalledWith(expect.objectContaining({ id: 'build' }));
      expect(helpModule.printHelp).not.toHaveBeenCalled();
      expect(code).toBe(0);
    });

    it('prints the plain listing for help help', async () => {
      const code = await createMenu(makeConfig()).run(['help', 'help']);
      expect(helpModule.printHelp).toHaveBeenCalledOnce();
      expect(code).toBe(0);
    });

    it('returns 1 with suggestions for help <unknown id>', async () => {
      const code = await createMenu(makeConfig()).run(['help', 'biuld']);
      expect(code).toBe(1);
      expect(stderrText()).toContain('Unknown command: biuld');
      expect(stderrText()).toContain('Did you mean: build');
    });

    it('prints the JSON listing for help --json and for --help --json', async () => {
      const spy = vi.spyOn(helpModule, 'printHelpJson').mockImplementation(() => {});
      expect(await createMenu(makeConfig()).run(['help', '--json'])).toBe(0);
      expect(await createMenu(makeConfig()).run(['--help', '--json'])).toBe(0);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy.mock.calls[0]![2]).toBeUndefined();
    });

    it('passes the target to the JSON renderer for help <id> --json', async () => {
      const spy = vi.spyOn(helpModule, 'printHelpJson').mockImplementation(() => {});
      await createMenu(makeConfig()).run(['help', 'build', '--json']);
      expect(spy.mock.calls[0]![2]).toEqual(expect.objectContaining({ id: 'build' }));
    });

    it('describes a hidden, helpHidden command on explicit request', async () => {
      const spy = vi.spyOn(helpModule, 'printCommandHelp').mockImplementation(() => {});
      const config = makeConfig({
        commands: [makeCommand({ id: 'secret', key: null, label: 'S', hidden: true, helpHidden: true })],
      });
      expect(await createMenu(config).run(['help', 'secret'])).toBe(0);
      expect(spy).toHaveBeenCalledOnce();
    });

    describe('<id> --help', () => {
      it('shows command help when the command declares usage', async () => {
        const runSpy = vi.fn();
        const spy = vi.spyOn(helpModule, 'printCommandHelp').mockImplementation(() => {});
        const config = makeConfig({
          commands: [makeCommand({ id: 'build', key: 'b', label: 'B', usage: 'cli build', run: runSpy })],
        });
        expect(await createMenu(config).run(['build', '--help'])).toBe(0);
        expect(await createMenu(config).run(['build', '-h'])).toBe(0);
        expect(spy).toHaveBeenCalledTimes(2);
        expect(runSpy).not.toHaveBeenCalled();
      });

      it('shows command help when the command declares details', async () => {
        const runSpy = vi.fn();
        const spy = vi.spyOn(helpModule, 'printCommandHelp').mockImplementation(() => {});
        const config = makeConfig({
          commands: [makeCommand({ id: 'build', key: 'b', label: 'B', details: 'More', run: runSpy })],
        });
        await createMenu(config).run(['build', '--help']);
        expect(spy).toHaveBeenCalledOnce();
        expect(runSpy).not.toHaveBeenCalled();
      });

      it('forwards --help to the handler when the command declares neither', async () => {
        const runSpy = vi.fn();
        const spy = vi.spyOn(helpModule, 'printCommandHelp').mockImplementation(() => {});
        const config = makeConfig({
          commands: [makeCommand({ id: 'test', key: 't', label: 'T', run: runSpy })],
        });
        await createMenu(config).run(['test', '--help']);
        expect(runSpy).toHaveBeenCalledWith(['--help']);
        expect(spy).not.toHaveBeenCalled();
      });
    });
  });

  // -------------------------------------------------------------------------
  // Unknown command
  // -------------------------------------------------------------------------

  describe('run([\'unknown\'])', () => {
    it('returns non-zero for an unknown command', async () => {
      const menu = createMenu(makeConfig());
      const code = await menu.run(['does-not-exist']);
      expect(code).not.toBe(0);
    });

    it('writes an error to stderr for unknown command', async () => {
      const menu = createMenu(makeConfig());
      await menu.run(['does-not-exist']);
      expect(process.stderr.write).toHaveBeenCalledWith(
        expect.stringContaining('does-not-exist'),
      );
    });

    it('suggests similar commands and points to help', async () => {
      await createMenu(makeConfig()).run(['biuld']);
      const text = vi.mocked(process.stderr.write).mock.calls.map((c) => String(c[0])).join('');
      expect(text).toContain('Unknown command: biuld');
      expect(text).toContain('Did you mean: build?');
      expect(text).toContain("Run 'help' to list available commands.");
    });

    it('omits the suggestion line when nothing is similar', async () => {
      await createMenu(makeConfig()).run(['zzzzzz']);
      const text = vi.mocked(process.stderr.write).mock.calls.map((c) => String(c[0])).join('');
      expect(text).not.toContain('Did you mean');
      expect(text).toContain("Run 'help'");
    });

    it('does not suggest helpHidden commands, but does suggest setup and help', async () => {
      const config = makeConfig({
        setupComponents: [makeSetupComponent('node')],
        commands: [makeCommand({ id: 'secrets', key: null, label: 'S', helpHidden: true })],
      });
      await createMenu(config).run(['secret']);
      let text = vi.mocked(process.stderr.write).mock.calls.map((c) => String(c[0])).join('');
      expect(text).not.toContain('Did you mean');

      vi.mocked(process.stderr.write).mockClear();
      await createMenu(config).run(['setpu']);
      text = vi.mocked(process.stderr.write).mock.calls.map((c) => String(c[0])).join('');
      expect(text).toContain('Did you mean: setup?');
    });
  });

  // -------------------------------------------------------------------------
  // Interactive menu fallback
  // -------------------------------------------------------------------------

  describe('run([]) — interactive menu', () => {
    let originalStdinIsTTY: boolean | undefined;

    beforeEach(() => {
      originalStdinIsTTY = process.stdin.isTTY;
    });

    afterEach(() => {
      Object.defineProperty(process.stdin, 'isTTY', { value: originalStdinIsTTY, configurable: true });
    });

    it('launches the interactive menu when stdin is a TTY', async () => {
      Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
      const menu = createMenu(makeConfig());
      const code = await menu.run([]);
      expect(menuModule.showInteractiveMenu).toHaveBeenCalledOnce();
      expect(code).toBe(0);
    });

    it('returns non-zero when no command given and stdin is not a TTY', async () => {
      Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
      const menu = createMenu(makeConfig());
      const code = await menu.run([]);
      expect(menuModule.showInteractiveMenu).not.toHaveBeenCalled();
      expect(code).not.toBe(0);
    });

    it('writes an error to stderr when no TTY and no command', async () => {
      Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
      const menu = createMenu(makeConfig());
      await menu.run([]);
      expect(process.stderr.write).toHaveBeenCalled();
    });

    it('lists the available commands when no TTY and no command', async () => {
      Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
      await createMenu(makeConfig()).run([]);
      const text = vi.mocked(process.stderr.write).mock.calls.map((c) => String(c[0])).join('');
      expect(text).toContain('Available commands: build, test, help');
    });
  });

  // -------------------------------------------------------------------------
  // Setup dispatch
  // -------------------------------------------------------------------------

  describe('run([\'setup\']) — setup dispatch', () => {
    it('delegates to runSetup when setupComponents are defined', async () => {
      const components = [makeSetupComponent('node')];
      const menu = createMenu(makeConfig({ setupComponents: components }));
      const code = await menu.run(['setup']);
      expect(setupModule.runSetup).toHaveBeenCalledWith(components, []);
      expect(code).toBe(0);
    });

    it('passes setup flags to runSetup', async () => {
      const components = [makeSetupComponent('node')];
      const menu = createMenu(makeConfig({ setupComponents: components }));
      await menu.run(['setup', '--all']);
      expect(setupModule.runSetup).toHaveBeenCalledWith(components, ['--all']);
    });

    it('returns runSetup exit code on failure', async () => {
      vi.spyOn(setupModule, 'runSetup').mockResolvedValue(1);
      const menu = createMenu(makeConfig({ setupComponents: [makeSetupComponent('node')] }));
      const code = await menu.run(['setup']);
      expect(code).toBe(1);
    });

    it('treats setup as unknown command when no setupComponents defined', async () => {
      const menu = createMenu(makeConfig({ setupComponents: undefined, commands: [] }));
      const code = await menu.run(['setup']);
      expect(setupModule.runSetup).not.toHaveBeenCalled();
      expect(code).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  // Pre-flight checks
  // -------------------------------------------------------------------------

  describe('pre-flight checks', () => {
    it('runs preflight checks before dispatch', async () => {
      const checkSpy = vi.fn();
      const menu = createMenu(makeConfig({ preflightChecks: [checkSpy] }));
      await menu.run(['help']);
      expect(checkSpy).toHaveBeenCalledOnce();
    });

    it('returns the PreflightError exitCode when a check fails', async () => {
      const failingCheck = (): void => {
        throw new PreflightError('Bad environment', 2);
      };
      const menu = createMenu(makeConfig({ preflightChecks: [failingCheck] }));
      const code = await menu.run(['help']);
      expect(code).toBe(2);
    });

    it('writes the PreflightError message to stderr', async () => {
      const failingCheck = (): void => {
        throw new PreflightError('Bad environment', 2);
      };
      const menu = createMenu(makeConfig({ preflightChecks: [failingCheck] }));
      await menu.run(['help']);
      expect(process.stderr.write).toHaveBeenCalledWith(
        expect.stringContaining('Bad environment'),
      );
    });

    it('re-throws non-PreflightError exceptions from checks', async () => {
      const failingCheck = (): void => {
        throw new Error('Unexpected crash');
      };
      const menu = createMenu(makeConfig({ preflightChecks: [failingCheck] }));
      await expect(menu.run(['help'])).rejects.toThrow('Unexpected crash');
    });

    it('does not dispatch help when a preflight check fails', async () => {
      const failingCheck = (): void => {
        throw new PreflightError('Fail', 1);
      };
      const menu = createMenu(makeConfig({ preflightChecks: [failingCheck] }));
      await menu.run(['help']);
      expect(helpModule.printHelp).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // No process.exit()
  // -------------------------------------------------------------------------

  it('never calls process.exit()', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit was called');
    });
    const originalStdinIsTTY = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });

    try {
      const menu = createMenu(makeConfig());
      await menu.run(['help']);
      await menu.run(['build']);
      await menu.run(['does-not-exist']);

      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: originalStdinIsTTY, configurable: true });
    }
  });
});
