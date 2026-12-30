// The HTML the production server sends for /library and /insights holds the page header and a
// loading status before any script runs. Both pages are prerendered, and their Suspense fallback
// is what a reader or a crawler gets before hydration. Without it the server HTML is empty, and
// the header only appears after the client code runs.

// Read by the BUILT server, not `next dev`: the dev server does not prerender, so it would show
// the fallback whether or not the build produces it, and this check would prove nothing.
// No browser: the check reads the raw bytes with fetch, so it runs without Chromium and does
// not wait for hydration, which is exactly the moment it is meant to test.

// The check looks inside the fallback that PageLoading renders, not for any role="status" on the
// page: the shell has loading statuses of its own (Updates, FollowBar), so a page-wide match
// would pass without the fallback.

import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../../lib/scan.mjs";
import { startStudio } from "../harness.mjs";

let studio;

before(async () => {
  assert.ok(existsSync(join(ROOT, "dist/app/apps/studio/server.js")), "This tests the built server: run npm run test:e2e:built, which builds it.");
  // The key is a fake and the Anthropic URL is a closed port, so nothing reaches a real provider
  // even if a page asks for one. The harness gives the studio a scratch KNITTED_HOME and a free port.
  studio = await startStudio({ prod: true, env: { ANTHROPIC_API_KEY: "sk-test-not-real", KNITTED_ANTHROPIC_URL: "http://127.0.0.1:9" } });
});
after(async () => { await studio?.stop(); });

async function serverHtml(path) {
  const res = await fetch(studio.url + path);
  assert.equal(res.status, 200, `${path} answered ${res.status}`);
  return res.text();
}

// The PageLoading wrapper, `<div class="page">`, that holds the header with this title, read to
// its matching </div>. Divs nest (the status is a div inside it), so the end is found by counting
// opens and closes, not by the first </div>.
function fallbackWith(html, title) {
  const h1 = html.search(new RegExp(`<h1[^>]*>${title}</h1>`));
  assert.ok(h1 >= 0, `the header "${title}" is not in the server HTML`);
  const start = html.lastIndexOf('<div class="page"', h1);
  assert.ok(start >= 0, `the header "${title}" is not inside the page wrapper the fallback renders`);
  const tags = /<(\/?)div[\s>]/g;
  tags.lastIndex = start;
  let depth = 0;
  for (let m; (m = tags.exec(html));) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, html.indexOf(">", m.index) + 1);
  }
  assert.fail(`the page wrapper around "${title}" never closes in the server HTML`);
}

test("/library's fallback holds its header and the SkeletonSection loading status", async () => {
  const page = fallbackWith(await serverHtml("/library"), "What every project shares");
  // SkeletonSection's own tiles sit directly inside its role="status" element.
  assert.match(page, /<div role="status" aria-label="Loading"><div class="sk-tiles"/, "the Library fallback has no SkeletonSection loading status after its header");
});

test("/insights' fallback holds its header and the height loading status", async () => {
  const page = fallbackWith(await serverHtml("/insights"), "What works");
  // PageLoading's height branch: the status element is the wrapper of the 240px skeleton.
  assert.match(page, /<div role="status" aria-label="Loading"><div class="skeleton" style="width:100%;height:240px"/, "the Insights fallback has no height loading status after its header");
});
