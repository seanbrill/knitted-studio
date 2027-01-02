// The perf scripts must never go near a real library, and must give the same fixture for the same seed.

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { codeFrame } from "./perf/content.mjs";
import { assertSafeHome, protectedFolders, rng } from "./perf/lib.mjs";

test("an unset KNITTED_HOME fails the check", () => {
  assert.throws(() => assertSafeHome(undefined), /KNITTED_HOME is not set/);
  assert.throws(() => assertSafeHome(""), /KNITTED_HOME is not set/);
});

test("the maintainer's library and the app's userData fail the check, as do places inside or above them", () => {
  for (const p of protectedFolders()) {
    assert.throws(() => assertSafeHome(p), /real library/);
    assert.throws(() => assertSafeHome(join(p, "library")), /real library/);
  }
  assert.throws(() => assertSafeHome(homedir()), /root or home|real library/);
  assert.throws(() => assertSafeHome("/"), /root or home|real library/);
  assert.throws(() => assertSafeHome(join(homedir(), ".knitted-studio", "..", ".knitted-studio")), /real library/);
});

test("a temp folder passes the check", () => {
  const dir = mkdtempSync(join(tmpdir(), "knitted-perf-test-"));
  assert.ok(assertSafeHome(dir));
});

test("the same seed gives the same numbers and the same code, another seed does not", () => {
  const a = rng(7), b = rng(7), c = rng(8);
  const seq = (r) => Array.from({ length: 5 }, () => r.next());
  assert.deepEqual(seq(a), seq(b));
  assert.notDeepEqual(seq(rng(7)), seq(c));
  const make = (s) => codeFrame(rng(s), { htmlBytes: 12_000, cssBytes: 6_000, yarn: ["yn_AAAAAAAAAAAAAAAAAAAA"] });
  assert.deepEqual(make(3), make(3));
  const { html, css } = make(3);
  assert.ok(html.length >= 12_000 && html.length < 13_500 && css.length >= 6_000 && css.length < 6_600);
  assert.doesNotMatch(html, /<script|https?:|\son[a-z]+=/i);
});
