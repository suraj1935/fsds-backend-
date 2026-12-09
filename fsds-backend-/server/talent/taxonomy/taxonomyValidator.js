/**
 * Validates the structure and consistency of the skills taxonomy.
 * Ensures:
 * - Version and status strings exist.
 * - Every skill has name, category, aliases (array), and ambiguous (boolean).
 * - Canonical skill names are unique.
 * - Aliases are unique across all skills (no collision).
 * - Every certification has name, category, and aliases (array).
 * - Canonical certification names are unique.
 */
function validateTaxonomy(taxonomy) {
  const errors = [];
  if (!taxonomy || typeof taxonomy !== "object") {
    return { ok: false, errors: ["Taxonomy must be an object."] };
  }
  if (!taxonomy.version || typeof taxonomy.version !== "string") {
    errors.push("Taxonomy must have a version string.");
  }
  if (!taxonomy.status || typeof taxonomy.status !== "string") {
    errors.push("Taxonomy must have a status string.");
  }
  if (!Array.isArray(taxonomy.skills) || taxonomy.skills.length === 0) {
    errors.push("Taxonomy must contain a non-empty skills array.");
  }
  if (!Array.isArray(taxonomy.certifications)) {
    errors.push("Taxonomy must contain a certifications array.");
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const seenSkillNames = new Set();
  const seenSkillAliases = new Map(); // alias.toLowerCase() -> skillName
  const categories = new Set();

  for (const s of taxonomy.skills) {
    if (!s.name || typeof s.name !== "string") {
      errors.push(`Skill entry missing valid name: ${JSON.stringify(s)}`);
      continue;
    }
    if (!s.category || typeof s.category !== "string") {
      errors.push(`Skill "${s.name}" missing category.`);
    } else {
      categories.add(s.category);
    }
    if (typeof s.ambiguous !== "boolean") {
      errors.push(`Skill "${s.name}" missing boolean "ambiguous" flag.`);
    }
    if (!Array.isArray(s.aliases)) {
      errors.push(`Skill "${s.name}" aliases must be an array.`);
    }

    const normName = s.name.trim().toLowerCase();
    if (seenSkillNames.has(normName)) {
      errors.push(`Duplicate canonical skill name "${s.name}".`);
    }
    seenSkillNames.add(normName);

    // Register canonical name in alias map to prevent cross-name/alias collisions
    seenSkillAliases.set(normName, s.name);

    if (Array.isArray(s.aliases)) {
      for (const alias of s.aliases) {
        if (!alias || typeof alias !== "string") {
          errors.push(`Skill "${s.name}" contains invalid alias.`);
          continue;
        }
        const normAlias = alias.trim().toLowerCase();
        if (seenSkillAliases.has(normAlias) && seenSkillAliases.get(normAlias) !== s.name) {
          errors.push(`Duplicate skill alias "${alias}" in skill "${s.name}"; already claimed by "${seenSkillAliases.get(normAlias)}".`);
        }
        seenSkillAliases.set(normAlias, s.name);
      }
    }
  }

  const seenCertNames = new Set();
  for (const c of taxonomy.certifications) {
    if (!c.name || typeof c.name !== "string") {
      errors.push(`Certification entry missing valid name: ${JSON.stringify(c)}`);
      continue;
    }
    if (!c.category || typeof c.category !== "string") {
      errors.push(`Certification "${c.name}" missing category.`);
    } else {
      categories.add(c.category);
    }
    if (!Array.isArray(c.aliases)) {
      errors.push(`Certification "${c.name}" aliases must be an array.`);
    }
    const normCert = c.name.trim().toLowerCase();
    if (seenCertNames.has(normCert)) {
      errors.push(`Duplicate canonical certification name "${c.name}".`);
    }
    seenCertNames.add(normCert);
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    skillsCount: seenSkillNames.size,
    categoriesCount: categories.size,
    certificationsCount: seenCertNames.size,
  };
}

module.exports = {
  validateTaxonomy,
};
