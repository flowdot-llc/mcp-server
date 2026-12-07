/**
 * `flowdot-mcp update [--check]` — install a newer FlowDot MCP server only when it is proven by a
 * post-quantum release signature (Docs/POST_QUANTUM.md section 2b row M). Same verified path as
 * `flowdot update`: signed manifest from the Hub (tunnel) → pinned-key check → sha512 of the npm
 * tarball → `npm ci` from the shrinkwrap inside it → global install of that folder.
 *
 * Run the installed `flowdot-mcp`; `npx -y @flowdot.ai/mcp-server` downloads from npm, unverified,
 * on every start.
 */
import './pq-tunnel-install.js'; // the Hub request below is sealed to the pinned Hub key
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadVerified, fetchVerifiedLatest, isNewer, stageAndInstall } from '@flowdot.ai/pq/updater';

export const MCP_PACKAGE = '@flowdot.ai/mcp-server';

export function installedVersion(): string {
  const pj = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
  return String((JSON.parse(fs.readFileSync(pj, 'utf8')) as { version?: string }).version ?? '0.0.0');
}

export async function runUpdate(argv: string[]): Promise<number> {
  const check = argv.includes('--check');
  const current = installedVersion();
  const hubUrl = process.env.FLOWDOT_HUB_URL || 'https://flowdot.ai';
  try {
    const latest = await fetchVerifiedLatest(hubUrl, MCP_PACKAGE);
    if (!isNewer(latest.version, current)) {
      console.log(`flowdot-mcp ${current} is up to date (latest signed release: ${latest.version}).`);
      return 0;
    }
    if (check) {
      console.log(`A newer signed release is available: ${latest.version} (installed: ${current}). Run: flowdot-mcp update`);
      return 0;
    }
    console.log(`Verified signed release ${latest.version}; downloading…`);
    const tarball = await downloadVerified(latest);
    const dir = await stageAndInstall(latest, tarball, path.join(os.homedir(), '.flowdot', 'releases'));
    console.log(`flowdot-mcp ${latest.version} installed from ${dir}. Restart your MCP client to load it.`);
    return 0;
  } catch (error) {
    console.error(`Update refused: ${(error as Error).message}`);
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  void runUpdate(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
