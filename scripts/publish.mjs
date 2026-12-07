#!/usr/bin/env node
/**
 * publish.mjs — atomic publish with file: dependency swap.
 *
 * mcp-server depends on @flowdot.ai/api via "file:../flowdot-api" for local
 * development. On publish, we must temporarily swap that reference to the
 * latest published version on npm, run the full gate via prepublishOnly,
 * then publish, then restore the file: reference. The restore runs in a
 * finally block so local state is never left broken, even on failure.
 *
 * Usage (local):   npm run publish:safe
 * Usage (CI):      called by .github/workflows/publish.yml on v* tag push
 */

import { packTarball, signTarball, uploadManifest, writeRuntimeShrinkwrap } from '@flowdot.ai/pq/publisher';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const PKG_PATH = path.resolve('package.json');
const LOCK_PATH = path.resolve('package-lock.json');

const SWAPS = [
  {
    pkgField: 'dependencies',
    depName: '@flowdot.ai/guardian-agent',
    fileRef: 'file:../guardian-agent-ts',
  },
  // NOTE: @flowdot.ai/documents, /browser-driver, /cli-qa-engine, /platform-learn and
  // /api are intentionally NOT here. All five are esbuild-inlined into dist/vendor/ at
  // build time (scripts/inline-engine.mjs) — they are devDependencies, never published
  // runtime dependencies. See PUBLISHING_GUIDE.md.
  //
  // @flowdot.ai/api was in this list until 2026-08-03. Swapping it to a published
  // range is what put `"@flowdot.ai/api": "^1.2.9"` in the shipped tarball and forced
  // a readable, proprietary package onto npm. Do not add it back. `api` is
  // `private: true`; npm would refuse to publish it, and a swap here would only
  // produce a manifest pointing at a package that no longer exists.
];

function run(cmd, opts = {}) {
  console.log(`$ ${cmd}`);
  execSync(cmd, { stdio: 'inherit', ...opts });
}

function getLatestNpmVersion(pkgName) {
  try {
    const out = execSync(`npm view "${pkgName}" version`, { encoding: 'utf-8' }).trim();
    if (!/^\d+\.\d+\.\d+/.test(out)) {
      throw new Error(`unexpected npm view output: "${out}"`);
    }
    return out;
  } catch (err) {
    throw new Error(`Could not resolve latest version of ${pkgName}: ${err.message}`);
  }
}

const HUB_URL = process.env.FLOWDOT_HUB_URL || 'https://flowdot.ai';

async function main() {
  // Snapshot original files for restore
  const originalPkgJson = fs.readFileSync(PKG_PATH, 'utf-8');
  const originalLock = fs.existsSync(LOCK_PATH) ? fs.readFileSync(LOCK_PATH, 'utf-8') : null;

  try {
    const pkg = JSON.parse(originalPkgJson);

    // Apply all swaps
    for (const swap of SWAPS) {
      const current = pkg[swap.pkgField]?.[swap.depName];
      if (current === undefined) {
        throw new Error(
          `Expected ${swap.pkgField}.${swap.depName} to exist in package.json`,
        );
      }
      if (current !== swap.fileRef) {
        console.warn(
          `[publish] warning: ${swap.depName} is "${current}", expected "${swap.fileRef}". Proceeding.`,
        );
      }
      const version = getLatestNpmVersion(swap.depName);
      const pinned = `^${version}`;
      pkg[swap.pkgField][swap.depName] = pinned;
      console.log(`[publish] ${swap.depName}: ${current} -> ${pinned}`);
    }

    // Write swapped package.json
    fs.writeFileSync(PKG_PATH, JSON.stringify(pkg, null, 2) + '\n');

    // Delete the lockfile so it regenerates cleanly from the swapped package.json.
    // Keeping it makes npm report "up to date" and preserve the stale
    // "file:../flowdot-api" / "file:../guardian-agent-ts" link entries, which fail
    // to resolve on a CI runner where the sibling dirs don't exist. The original
    // lockfile is snapshotted above and restored in the finally block.
    if (fs.existsSync(LOCK_PATH)) {
      fs.unlinkSync(LOCK_PATH);
      console.log('[publish] removed stale package-lock.json (regenerating)');
    }

    // Update lockfile to match new pinned versions
    run('npm install --package-lock-only --ignore-scripts');

    // Post-quantum release (Docs/POST_QUANTUM.md row M): ship the tested runtime dependency
    // tree with sha512 hashes inside the tarball, then sign that exact tarball.
    const deps = writeRuntimeShrinkwrap(process.cwd());
    console.log(`[publish] npm-shrinkwrap.json: ${deps} runtime packages pinned with sha512`);

    // The full gate, run explicitly because the tarball is published as a file below.
    run('npm run prepublishOnly');
    const tarball = packTarball(process.cwd());
    const signed = signTarball(tarball);
    const manifestDir = path.resolve('release-manifests');
    fs.mkdirSync(manifestDir, { recursive: true });
    const manifestFile = path.join(manifestDir, `${tarball.name.replace(/[@/]/gu, '_')}-${tarball.version}.json`);
    fs.writeFileSync(manifestFile, JSON.stringify(signed, null, 2) + '\n');
    console.log(`[publish] signed release manifest: ${path.relative(process.cwd(), manifestFile)}`);

    // Publish exactly the signed file. No --provenance because the repo is private (npm
    // provenance requires public source for sigstore transparency log).
    run(`npm publish "${tarball.file}" --access public`);
    fs.rmSync(tarball.file, { force: true });

    const up = await uploadManifest(HUB_URL, signed);
    if (up.ok) {
      console.log(`[publish] release manifest stored on ${HUB_URL} (HTTP ${up.status})`);
    } else {
      console.error(`[publish] WARNING: Hub refused the release manifest (HTTP ${up.status}): ${up.body.slice(0, 300)}`);
      console.error(`[publish] upload it later: POST ${HUB_URL}/api/releases/manifests with ${path.relative(process.cwd(), manifestFile)}`);
      process.exitCode = 3;
    }

    console.log('\n[publish] SUCCESS');
  } catch (err) {
    console.error(`\n[publish] FAILED: ${err.message}`);
    process.exitCode = 1;
  } finally {
    fs.rmSync(path.resolve('npm-shrinkwrap.json'), { force: true });
    // Always restore, even on failure
    try {
      fs.writeFileSync(PKG_PATH, originalPkgJson);
      if (originalLock !== null) {
        fs.writeFileSync(LOCK_PATH, originalLock);
      }
      console.log('[publish] restored package.json and package-lock.json to file: references');
    } catch (restoreErr) {
      console.error(
        `\n[publish] CRITICAL: failed to restore package.json/lock: ${restoreErr.message}`,
      );
      console.error('[publish] your working tree may be in an inconsistent state — check git status.');
      process.exitCode = 2;
    }
  }
}

await main();
