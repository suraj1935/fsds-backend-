const { test } = require("node:test");
const assert = require("node:assert/strict");
const config = require("../../config");

test("TALENT_INTAKE_ENABLED Parsing in config.js", () => {
  const parse = config.parseTruthyEnv;
  assert.equal(typeof parse, "function");

  // Truthy cases (any case)
  assert.equal(parse("true"), true);
  assert.equal(parse("TRUE"), true);
  assert.equal(parse("True"), true);
  assert.equal(parse(" 1 "), true);
  assert.equal(parse("1"), true);
  assert.equal(parse("yes"), true);
  assert.equal(parse("YES"), true);
  assert.equal(parse("Yes"), true);
  assert.equal(parse("on"), true);
  assert.equal(parse("ON"), true);
  assert.equal(parse("On"), true);

  // Falsy / off cases
  assert.equal(parse("false"), false);
  assert.equal(parse("FALSE"), false);
  assert.equal(parse("0"), false);
  assert.equal(parse("no"), false);
  assert.equal(parse("NO"), false);
  assert.equal(parse("off"), false);
  assert.equal(parse("OFF"), false);
  assert.equal(parse(""), false);
  assert.equal(parse("   "), false);
  assert.equal(parse(undefined), false);
  assert.equal(parse(null), false);
  assert.equal(parse("random_string"), false);
});
