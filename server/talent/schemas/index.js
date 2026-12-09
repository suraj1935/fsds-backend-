const candidateProfile = require("./candidateProfileSchema");
const jobProfile = require("./jobRequirementProfileSchema");
const entities = require("./entitiesSchema");

module.exports = {
  ...candidateProfile,
  ...jobProfile,
  ...entities
};
