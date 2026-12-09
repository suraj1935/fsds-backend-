const { ITalentRepository } = require("./ITalentRepository");
const { SqliteTalentRepository } = require("./sqliteTalentRepository");
const { InMemoryTalentRepository } = require("./inMemoryTalentRepository");

module.exports = {
  ITalentRepository,
  SqliteTalentRepository,
  InMemoryTalentRepository,
};
