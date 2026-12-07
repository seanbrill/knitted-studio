#!/usr/bin/env node
// The pipeline's release (ci/ezpipeline/knitted-release.yaml): when this version is not in
// the FileFreak release folder yet, build every installer and publish them. EZPIPELINE runs
// the pipeline on the Mac (its Where it runs is that computer), where this builds all of
// them, the Mac's .dmg too, as npm run release does. Run anywhere else, in EZPIPELINE's
// container on Linux, it builds every installer but the .dmg.
//
//   node scripts/pipeline-release.mjs               on every run: publishes a new version
//   node scripts/pipeline-release.mjs --no-upload   builds into dist/desktop and stops,
//                                                    whatever the release folder holds
//
//   FILEFREAK_KEY   the release folder's write key (files:write), for a new version
//
// Off a Mac, macOS gets its .zip and no .dmg: a disk image is made with hdiutil, which only
// macOS has. Installed Mac apps update from the .zip, and the Download page offers the newest
// .dmg there is beside it (apps/site/lib/downloads.ts). npm run release on a Mac makes the
// .dmg: run on a version published without one, it replaces the files with a Mac's and adds
// it. electron-builder signs Mac apps only on a Mac, so off one after-pack.mjs signs them as
// a Mac would (mac-sign.mjs).
//
// Before it uploads, it checks what it built: the app's server as it will run on another
// computer (verify-builds.mjs --app), and on a Mac the packed app itself, opened with --smoke.
//
// A version already in the folder is left as it is, whoever put it there. npm run release
// uploads before it pushes, so the run its push starts finds the version up and goes on
// to build the site: one of the two uploads a version, never both.

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { realpathSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import builder from "electron-builder";
import { problem, published, unserved } from "./release-check.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const say = (m) => console.log(`pipeline-release: ${m}`);
const fail = (m) => { console.error(`pipeline-release: ${m}`); process.exit(1); };
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit" });
  if (r.status !== 0) fail(`${cmd} ${args.join(" ")} did not succeed.`);
};
const upload = !process.argv.includes("--no-upload");
// electron-builder asks npm (npm prefix -w) which folder the project is in, and npm prints
// anything shaped like a UUID as ***, so a path with one leads it to a folder that is not
// there: "Hook module path ../../scripts/after-pack.mjs resolves outside the workspace
// root". EZPIPELINE names its run folders on the Mac by the pipeline's id; the pipeline's
// "Fetch the code" puts the code where no UUID is, and ./knitted points there.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
if (UUID.test(realpathSync(root))) fail(`this checkout is in ${realpathSync(root)}, a path with a UUID in it, which npm prints as *** and electron-builder then cannot find. Build from a folder whose path has none (the pipeline's "Fetch the code" does this).`);
const onMac = process.platform === "darwin";
const { version } = JSON.parse(await readFile(join(root, "apps/studio/package.json"), "utf8"));
const inFolder = () => published(version).catch((e) => fail(`the release folder could not be read the way the apps read it: ${e.message}`));

if (upload) {
  if ((await inFolder())?.finished) {
    say(`v${version} is in the release folder already, so there is nothing to build. A push that changes the app gets the next version (the pipeline's "Give the app its next version", or GitHub's version workflow as a fallback), and the run for that builds it.`);
    // Said on every run, not first at the next version: whether its installers can go up.
    if (!process.env.FILEFREAK_KEY) say("FILEFREAK_KEY is not set, so the next version's installers cannot go up from here. Set it in EZPIPELINE to the release folder's write key.");
    else if (spawnSync("node", ["scripts/publish-release.mjs", "--check"], { cwd: root, stdio: "inherit" }).status !== 0) say("FILEFREAK_KEY cannot write to the release folder (above), so the next version's installers cannot go up from here.");
    process.exit(0);
  }
  if (!process.env.FILEFREAK_KEY) fail(`v${version} is new, and FILEFREAK_KEY is not set. Set it in EZPIPELINE to the release folder's write key.`);
  run("node", ["scripts/publish-release.mjs", "--check"]);                  // the key can write, before a long build
}

await rm(join(root, "dist/desktop"), { recursive: true, force: true });  // so only this build's installers go up
run("npm", ["run", "build:app"]);
// The server as it will run on someone else's computer: it answers, serves its scripts, styles
// and fonts, and reads no path from this one (0.1.43 did, and never opened on Windows).
run("node", ["scripts/verify-builds.mjs", "--app"]);
run("node", ["scripts/app-icons.mjs"]);
// electron-builder makes the Windows uninstaller by running the installer it has just made:
// with Wine anywhere but Windows, except on a Mac, where it reads the uninstaller out of the
// installer instead. Wine has no build for this ARM Linux host, so it goes the Mac's way.
// The check is used for nothing else (app-builder-lib/out/targets/nsis/NsisTarget.js).
const macosVersion = createRequire(import.meta.url)(join(root, "node_modules/app-builder-lib/out/util/macosVersion.js"));
if (process.platform === "linux") macosVersion.isMacOsCatalina = () => true;
// Each system's targets from electron-builder.yml (an empty list is all of them), and off a
// Mac all but its .dmg. It reads the hook's path there from the folder it runs in, which npm
// run desktop:dist makes apps/studio.
process.chdir(join(root, "apps/studio"));
await builder.build({ projectDir: ".", mac: onMac ? [] : ["zip:arm64", "zip:x64"], win: [], linux: [], publish: "never" })
  .catch((e) => fail(`electron-builder did not finish: ${e.message}`));

const built = (await readdir(join(root, "dist/desktop"))).filter((f) => /\.(zip|exe|appimage|dmg)$/i.test(f)).sort();
const missing = unserved(built);
if (missing.length) fail(`the build has no file for ${missing.join(", ")}: it made ${built.join(", ") || "nothing"}.`);
// On a Mac, a disk image for each kind of Mac, which the Download page offers.
for (const arch of onMac ? ["arm64", "x64"] : []) if (!built.includes(`knitted-${version}-mac-${arch}.dmg`)) fail(`the build has no .dmg for a Mac (${arch}): it made ${built.join(", ")}.`);
say(`built ${built.join(", ")}`);
// On a Mac, the packed app for this Mac opens: its window loads, asks its server, and reaches
// the app through its preload, in a library and settings of its own.
if (onMac) {
  const packed = join(root, "dist/desktop", process.arch === "arm64" ? "mac-arm64" : "mac", "knitted.app/Contents/MacOS/knitted");
  const scratch = await mkdtemp(join(tmpdir(), "knitted-smoke-"));
  const env = { ...process.env, KNITTED_HOME: join(scratch, "library") };
  delete env.ELECTRON_RUN_AS_NODE; // set by editors that run on Electron; the app would start as plain Node
  const r = spawnSync(packed, ["--smoke", `--user-data-dir=${join(scratch, "data")}`], { env, encoding: "utf8", timeout: 180_000 });
  const line = (r.stdout ?? "").split("\n").find((l) => l.includes('"smoke"'));
  if (r.status !== 0 || !line) fail(`the packed Mac app did not pass its smoke test (exit ${r.status ?? r.signal}): ${(line ?? r.stderr ?? "").slice(-600)}`);
  say(`the packed Mac app opens: ${line}`);
  await rm(scratch, { recursive: true, force: true });
}
if (!upload) process.exit(0);

// npm run release may have put this version up while this built. Then its files stay.
if ((await inFolder())?.finished) {
  say(`v${version} went up from elsewhere while this built (npm run release), so these are not uploaded.`);
  process.exit(0);
}
run("node", ["scripts/publish-release.mjs", "dist/desktop"]);
const wrong = await problem(version, await readFile(join(root, "dist/desktop/SHA256SUMS.txt"), "utf8"));
if (wrong) fail(wrong);
say(`v${version} is published${onMac ? ", with its .dmg" : ", without a .dmg"}. Installed apps (0.1.2 and later) are offered it the next time they check, and the site built next lists it.`);
