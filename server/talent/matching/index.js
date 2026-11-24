"use strict";

const constants = require("./constants");
const tfidf = require("./tfidf");
const candidateMatcher = require("./candidateMatcher");

module.exports = {
  ...constants,
  ...tfidf,
  ...candidateMatcher,
};
