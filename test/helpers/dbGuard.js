"use strict";

// Tests must never create or change the owner's real talent database, but that file may or may not exist on a
// given machine. So tests take a snapshot before they run and check afterwards that nothing changed, instead of
// asserting that the file does not exist.
const fs = require("node:fs");

function snapshotFile(p) {
  try {
    const st = fs.statSync(p);
    return { exists: true, size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return { exists: false };
  }
}

function assertSameSnapshot(assert, before, after, label) {
  assert.deepEqual(after, before, `${label} must not be created or modified by this test`);
}

module.exports = { snapshotFile, assertSameSnapshot };
