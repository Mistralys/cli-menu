import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

import { spawn } from 'node:child_process';
import { classifyFailure, createExec, resolveNpm, run, runNpm } from '../../../scripts/lib/exec.js';

const spawnMock = vi.mocked(spawn);
const fixture = (name: string) =>
  readFileSync(path.join(__dirname, '../../../fixtures/release-check', name), 'utf8');

const dirs: string[] = [];
function tempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'exec-test-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  spawnMock.mockClear();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const node = process.execPath;

describe('run', () => {
  it('spawns without a shell and with the child environment defaults', async () => {
    await run(node, ['-e', ''], { capture: 'text', env: { CUSTOM: '1' } });
    const options = spawnMock.mock.calls[0][2] as { shell: boolean; env: NodeJS.ProcessEnv };
    expect(options.shell).toBe(false);
    expect(options.env.npm_config_update_notifier).toBe('false');
    expect(options.env.npm_config_fund).toBe('false');
    expect(options.env.NO_COLOR).toBe('1');
    expect(options.env.CUSTOM).toBe('1');
    expect(options.env.PATH).toBe(process.env.PATH);
  });

  it("text mode returns strings and needs no scratch directory", async () => {
    const result = await run(node, ['-e', 'console.log("out"); console.error("err"); process.exitCode = 3'], { capture: 'text' });
    expect(result).toMatchObject({ exitCode: 3, timedOut: false, spawnError: null, stdout: 'out\n', stderr: 'err\n' });
  });

  it("log mode writes stdout, stderr and a combined log into logDir", async () => {
    const logDir = tempDir();
    const result = await run(node, ['-e', 'console.log("out"); console.error("err")'], { capture: 'log', logDir });
    if (!('stdoutPath' in result)) throw new Error('expected log result');
    expect(path.dirname(result.stdoutPath)).toBe(logDir);
    expect(readFileSync(result.stdoutPath, 'utf8')).toBe('out\n');
    expect(readFileSync(result.stderrPath, 'utf8')).toBe('err\n');
    const combined = readFileSync(result.logPath, 'utf8');
    expect(combined).toContain('out');
    expect(combined).toContain('err');
    expect(result.exitCode).toBe(0);
  });

  it('defaults to log mode and requires a logDir for it', async () => {
    await expect(run(node, ['-e', ''])).rejects.toThrow(TypeError);
  });

  it('rejects a missing logDir promptly instead of hanging', async () => {
    await expect(
      run(node, ['-e', ''], { capture: 'log', logDir: path.join(tempDir(), 'missing') }),
    ).rejects.toThrow(TypeError);
  });

  it('returns promptly on timeout when a grandchild holds the pipes', async () => {
    const script =
      "require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},8000)'],{stdio:'inherit'});setTimeout(()=>{},30000)";
    const started = Date.now();
    const result = await run(node, ['-e', script], { capture: 'text', timeoutMs: 300 });
    expect(result.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it('kills the child on timeout and sets timedOut', async () => {
    const result = await run(node, ['-e', 'setTimeout(() => {}, 30000)'], { capture: 'text', timeoutMs: 200 });
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
  });

  it('reports a spawn error for a missing command', async () => {
    const result = await run('definitely-not-a-command-xyz', [], { capture: 'text' });
    expect(result.spawnError).toBe('ENOENT');
    expect(result.exitCode).toBeNull();
  });
});

describe('resolveNpm', () => {
  const noProbe = () => {
    throw new Error('must not probe PATH');
  };

  it('prefers npm_execpath naming an existing npm-cli.js', () => {
    const cli = path.join('/x', 'npm', 'bin', 'npm-cli.js');
    const exists = vi.fn(() => true);
    const inv = resolveNpm({ platform: 'linux', env: { npm_execpath: cli }, execPath: '/n/bin/node', onPath: noProbe, exists });
    expect(inv).toMatchObject({ via: 'npm_execpath', command: '/n/bin/node', prefixArgs: [cli] });
    expect(inv?.argv(['run', 'x'])).toEqual([cli, 'run', 'x']);
    expect(exists).toHaveBeenCalledTimes(1);
    expect(exists).toHaveBeenCalledWith(cli);
  });

  it('ignores npm_execpath that does not name npm-cli.js or does not exist', () => {
    const onPath = vi.fn(() => true);
    expect(resolveNpm({ platform: 'linux', env: { npm_execpath: '/x/yarn.js' }, onPath, exists: () => true })?.via).toBe('path');
    expect(resolveNpm({ platform: 'linux', env: { npm_execpath: '/x/npm-cli.js' }, onPath, exists: () => false })?.via).toBe('path');
  });

  it('uses PATH on POSIX and never probes a path next to execPath', () => {
    const exists = vi.fn(() => false);
    const onPath = vi.fn(() => true);
    const inv = resolveNpm({ platform: 'darwin', env: {}, execPath: '/opt/node/bin/node', onPath, exists });
    expect(inv).toMatchObject({ via: 'path', command: 'npm', prefixArgs: [] });
    expect(onPath).toHaveBeenCalledWith('npm');
    expect(exists).not.toHaveBeenCalled();
  });

  it('falls back to cmd.exe on Windows and never spawns npm.cmd directly', () => {
    const inv = resolveNpm({ platform: 'win32', env: {}, onPath: () => true, exists: () => false });
    expect(inv).toMatchObject({ via: 'cmd', command: 'cmd.exe' });
    expect(inv?.argv(['run', 'build'])).toEqual(['/d', '/s', '/c', 'npm', 'run', 'build']);
    expect(inv?.command).not.toMatch(/npm\.cmd/);
  });

  it('cmd.exe fallback throws on non-literal arguments', () => {
    const inv = resolveNpm({ platform: 'win32', env: {}, onPath: () => true, exists: () => false });
    for (const bad of ['a b', 'x&y', '"q"', '$(x)', '', 'a|b']) {
      expect(() => inv?.argv(['ok', bad])).toThrow(/Refusing/);
    }
    expect(() => inv?.argv(['--omit=dev', '--audit-level=high', '@scope/pkg'])).not.toThrow();
  });

  it('returns null when nothing resolves', () => {
    expect(resolveNpm({ platform: 'linux', env: {}, onPath: () => false, exists: () => false })).toBeNull();
    expect(resolveNpm({ platform: 'win32', env: {}, onPath: () => false, exists: () => false })).toBeNull();
  });
});

describe('runNpm', () => {
  function fakeNpmCli() {
    const dir = tempDir();
    const cli = path.join(dir, 'npm-cli.js');
    writeFileSync(cli, 'console.log(JSON.stringify(process.argv.slice(2)))');
    return cli;
  }

  it('spawns process.execPath with [npmCli, ...args] and returns the text result shape', async () => {
    const cli = fakeNpmCli();
    const result = await runNpm(['run', 'typecheck'], {
      capture: 'text',
      resolve: { env: { npm_execpath: cli } },
    });
    expect(spawnMock.mock.calls[0][0]).toBe(process.execPath);
    expect(spawnMock.mock.calls[0][1]).toEqual([cli, 'run', 'typecheck']);
    expect(result).toMatchObject({ exitCode: 0, stdout: '["run","typecheck"]\n' });
  });

  it('returns the log result shape in log mode', async () => {
    const cli = fakeNpmCli();
    const logDir = tempDir();
    mkdirSync(logDir, { recursive: true });
    const result = await runNpm(['ci'], { capture: 'log', logDir, resolve: { env: { npm_execpath: cli } } });
    if (!('logPath' in result)) throw new Error('expected log result');
    expect(readFileSync(result.stdoutPath, 'utf8')).toBe('["ci"]\n');
  });

  it('does not spawn when npm cannot be resolved', async () => {
    const result = await runNpm(['ci'], {
      capture: 'text',
      resolve: { platform: 'linux', env: {}, onPath: () => false, exists: () => false },
    });
    expect(result.spawnError).toBe('ENOENT');
    expect(spawnMock).not.toHaveBeenCalled();
  });
});

describe('classifyFailure', () => {
  it('detects network failures from the captured samples', () => {
    expect(classifyFailure(fixture('npm-audit-network-error.json'), '')).toBe('network');
    expect(classifyFailure('', fixture('npm-ci-enotfound.txt'))).toBe('network');
    for (const code of ['EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH']) {
      expect(classifyFailure('', `npm error ${code}`)).toBe('network');
    }
  });

  it('detects auth failures', () => {
    expect(classifyFailure('', fixture('npm-whoami-e401.txt'))).toBe('auth');
    expect(classifyFailure('npm error code ENEEDAUTH', '')).toBe('auth');
  });

  it('returns null for an unrelated failure', () => {
    expect(classifyFailure('', 'npm error code ELIFECYCLE\nnpm error Test failed')).toBeNull();
  });
});

describe('createExec', () => {
  it('returns run, runNpm and resolveNpm', () => {
    const exec = createExec();
    expect(Object.keys(exec).sort()).toEqual(['resolveNpm', 'run', 'runNpm']);
    for (const fn of Object.values(exec)) expect(typeof fn).toBe('function');
  });

  it('applies its env and resolve options', async () => {
    const exec = createExec({ env: { FROM_EXEC: 'yes' }, resolve: { platform: 'linux', env: {}, onPath: () => false, exists: () => false } });
    expect(exec.resolveNpm()).toBeNull();
    await exec.run(node, ['-e', ''], { capture: 'text' });
    expect((spawnMock.mock.calls[0][2] as { env: NodeJS.ProcessEnv }).env.FROM_EXEC).toBe('yes');
  });

  it('constructs nothing at import time', () => {
    expect(spawnMock).not.toHaveBeenCalled();
  });
});
