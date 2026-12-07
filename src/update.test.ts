import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  fetchVerifiedLatest: vi.fn(),
  downloadVerified: vi.fn(),
  stageAndInstall: vi.fn(),
}));
vi.mock('./pq-tunnel-install.js', () => ({}));
vi.mock('@flowdot.ai/pq/updater', async () => {
  const actual = await vi.importActual<typeof import('@flowdot.ai/pq/updater')>('@flowdot.ai/pq/updater');
  return { ...actual, fetchVerifiedLatest: m.fetchVerifiedLatest, downloadVerified: m.downloadVerified, stageAndInstall: m.stageAndInstall };
});
import { MCP_PACKAGE, installedVersion, runUpdate } from './update.js';

const manifest = (version: string) => ({ v: 1, package: MCP_PACKAGE, version, integrity: 'sha512-x' });
let log: ReturnType<typeof vi.spyOn>;
let err: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.clearAllMocks();
  log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { log.mockRestore(); err.mockRestore(); });

describe('flowdot-mcp update (post-quantum verified)', () => {
  it('asks the Hub for the MCP server package', async () => {
    m.fetchVerifiedLatest.mockResolvedValue(manifest(installedVersion()));
    expect(await runUpdate([])).toBe(0);
    expect(m.fetchVerifiedLatest.mock.calls[0]![1]).toBe('@flowdot.ai/mcp-server');
    expect(m.downloadVerified).not.toHaveBeenCalled();
  });

  it('--check reports a newer version and installs nothing', async () => {
    m.fetchVerifiedLatest.mockResolvedValue(manifest('999.0.0'));
    expect(await runUpdate(['--check'])).toBe(0);
    expect(m.downloadVerified).not.toHaveBeenCalled();
    expect(m.stageAndInstall).not.toHaveBeenCalled();
  });

  it('installs a newer verified version through the verified path', async () => {
    const latest = manifest('999.0.0');
    m.fetchVerifiedLatest.mockResolvedValue(latest);
    m.downloadVerified.mockResolvedValue(Buffer.from('t'));
    m.stageAndInstall.mockResolvedValue('/x/package');
    expect(await runUpdate([])).toBe(0);
    expect(m.downloadVerified).toHaveBeenCalledWith(latest);
    expect(m.stageAndInstall.mock.calls[0]![0]).toBe(latest);
  });

  it('a verification failure refuses the update with exit code 1 and installs nothing', async () => {
    m.fetchVerifiedLatest.mockRejectedValue(new Error('release manifest signature does not verify'));
    expect(await runUpdate([])).toBe(1);
    expect(m.stageAndInstall).not.toHaveBeenCalled();
    expect(String(err.mock.calls[0]![0])).toMatch(/Update refused: .*does not verify/);
  });

  it('never downgrades', async () => {
    m.fetchVerifiedLatest.mockResolvedValue(manifest('0.0.1'));
    expect(await runUpdate([])).toBe(0);
    expect(m.downloadVerified).not.toHaveBeenCalled();
  });
});
