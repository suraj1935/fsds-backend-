const defaultTaxonomy = require("../taxonomy/skills.json");

const DEGREE_PATTERNS = [
  {
    name: "PhD",
    regex: /(?<![a-zA-Z0-9])(?:Ph\.?D\.?|Doctor of Philosophy|Doctorate)(?![a-zA-Z0-9])/i,
  },
  {
    name: "M.Tech",
    regex: /(?<![a-zA-Z0-9])(?:M\.?Tech\.?|Master of Technology)(?![a-zA-Z0-9])/i,
  },
  {
    name: "MCA",
    regex: /(?<![a-zA-Z0-9])(?:MCA|Master of Computer Applications?)(?![a-zA-Z0-9])/i,
  },
  {
    name: "MBA",
    regex: /(?<![a-zA-Z0-9])(?:MBA|Master of Business Administration)(?![a-zA-Z0-9])/i,
  },
  {
    name: "M.Sc",
    regex: /(?<![a-zA-Z0-9])(?:M\.?Sc\.?|Master of Science)(?![a-zA-Z0-9])/i,
  },
  {
    name: "B.Tech",
    regex: /(?<![a-zA-Z0-9])(?:B\.?Tech\.?|Bachelor of Technology)(?![a-zA-Z0-9])/i,
  },
  {
    name: "BE",
    regex: /(?<![a-zA-Z0-9])(?:B\.?E\.?|Bachelor of Engineering)(?![a-zA-Z0-9])/i,
  },
  {
    name: "BCA",
    regex: /(?<![a-zA-Z0-9])(?:BCA|Bachelor of Computer Applications?)(?![a-zA-Z0-9])/i,
  },
  {
    name: "B.Sc",
    regex: /(?<![a-zA-Z0-9])(?:B\.?Sc\.?|Bachelor of Science)(?![a-zA-Z0-9])/i,
  },
];

const SECTION_HEADERS = [
  {
    name: "Skills",
    regex: /^(?:technical\s+skills|core\s+competencies|key\s+skills|skills\s*(?:&|and)?\s*technologies|technologies|tools\s*(?:&|and)?\s*technologies|tech\s+stack|skills)\b[:\s-]*$/i,
  },
  {
    name: "Experience",
    regex: /^(?:work\s+experience|professional\s+experience|employment\s+history|career\s+history|relevant\s+experience|work\s+history|experience)\b[:\s-]*$/i,
  },
  {
    name: "Projects",
    regex: /^(?:key\s+projects|academic\s+projects|personal\s+projects|selected\s+projects|notable\s+projects|project\s+experience|projects)\b[:\s-]*$/i,
  },
  {
    name: "Education",
    regex: /^(?:educational\s+background|academic\s+background|education\s*(?:&|and)?\s*qualifications|academic\s+qualifications|academics|education)\b[:\s-]*$/i,
  },
  {
    name: "Certifications",
    regex: /^(?:licenses\s*(?:&|and)?\s*certifications|professional\s+certifications|certifications\s*(?:&|and)?\s*licenses|certificates|certifications)\b[:\s-]*$/i,
  },
  {
    name: "Summary",
    regex: /^(?:professional\s+summary|executive\s+summary|profile\s+summary|career\s+summary|summary\s+of\s+qualifications|about\s+me|summary|profile)\b[:\s-]*$/i,
  },
];

/**
 * Splits plain text into logical sections based on common resume headings.
 */
function parseResumeSections(text) {
  const lines = (text || "").split(/\r?\n/);
  const sections = {
    Header: [],
    Skills: [],
    Experience: [],
    Projects: [],
    Education: [],
    Certifications: [],
    Summary: [],
    Other: [],
  };

  let currentSection = "Header";

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Strip markdown formatting if any (e.g. ## Experience -> Experience)
    const stripped = trimmed.replace(/^#+\s*/, "").replace(/^\*+\s*/, "").replace(/\*+$/, "").trim();

    let matchedHeader = null;
    for (const sh of SECTION_HEADERS) {
      if (sh.regex.test(stripped)) {
        matchedHeader = sh.name;
        break;
      }
    }

    if (matchedHeader) {
      currentSection = matchedHeader;
    } else {
      if (!sections[currentSection]) {
        sections[currentSection] = [];
      }
      sections[currentSection].push(rawLine);
    }
  }

  // Join section lines into text blocks
  const result = {};
  for (const [sec, arr] of Object.entries(sections)) {
    result[sec] = arr.join("\n");
  }
  return result;
}

/**
 * Escapes regex special characters except when building custom token patterns.
 */
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Builds boundary-safe matcher for skills and aliases.
 * Special-cases: C++, C#, .NET, Node.js.
 */
function buildSkillPattern(term) {
  const lower = term.toLowerCase();
  if (lower === "c++") {
    return /(?<![a-zA-Z0-9_#+])C\+\+(?![a-zA-Z0-9_#+])/;
  }
  if (lower === "c#") {
    return /(?<![a-zA-Z0-9_#+])C#(?![a-zA-Z0-9_#+])/;
  }
  if (lower === ".net") {
    return /(?<![a-zA-Z0-9_#+])\.NET(?![a-zA-Z0-9_#+])/i;
  }
  if (lower === "node.js") {
    return /(?<![a-zA-Z0-9_#+])Node\.js(?![a-zA-Z0-9_#+])/i;
  }

  const escaped = escapeRegex(term);
  return new RegExp(`(?<![a-zA-Z0-9_#+])${escaped}(?![a-zA-Z0-9_#+])`, "i");
}

/**
 * Pattern for ambiguous skills requiring exact case matching.
 */
function buildAmbiguousSkillPattern(term) {
  if (term === "C++") return /(?<![a-zA-Z0-9_#+])C\+\+(?![a-zA-Z0-9_#+])/;
  if (term === "C#") return /(?<![a-zA-Z0-9_#+])C#(?![a-zA-Z0-9_#+])/;
  const escaped = escapeRegex(term);
  return new RegExp(`(?<![a-zA-Z0-9_#+])${escaped}(?![a-zA-Z0-9_#+])`);
}

/**
 * Extracts explicit years of experience from text statements.
 * Checks for patterns like "5+ years of experience", "8 years in ...".
 * Returns largest plausible figure (1-50) or null.
 */
function extractExperienceYears(text) {
  if (!text || typeof text !== "string") return null;

  const patterns = [
    /(\d{1,2}(?:\.\d+)?)\+?\s*(?:to|-)\s*(\d{1,2}(?:\.\d+)?)\+?\s*(?:years?|yrs?)(?:\s+of)?\s+(?:hands-on\s+)?experience/gi,
    /(\d{1,2}(?:\.\d+)?)\+?\s*(?:years?|yrs?)(?:\s+of)?\s+(?:hands-on\s+)?experience/gi,
    /(?:(?:total\s+)?(?:work\s+)?experience\s*(?:of|:)\s*)(\d{1,2}(?:\.\d+)?)\+?\s*(?:years?|yrs?)/gi,
    /(?:over|more\s+than)\s+(\d{1,2}(?:\.\d+)?)\+?\s*(?:years?|yrs?)(?:\s+(?:of\s+)?experience|\s+working|\s+in)?/gi,
    /(?:having\s+)?(\d{1,2}(?:\.\d+)?)\+?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:hands-on\s+)?experience/gi,
    /(\d{1,2}(?:\.\d+)?)\+?\s*(?:years?|yrs?)\s+(?:in|of)\s+[a-zA-Z0-9\s,.-]+(?:engineering|development|industry|software|cloud|security|management)/gi,
  ];

  let maxYears = null;

  for (const pat of patterns) {
    let match;
    while ((match = pat.exec(text)) !== null) {
      // If range like "5 to 8 years", check both
      const num1 = parseFloat(match[1]);
      const num2 = match[2] ? parseFloat(match[2]) : null;

      const candidates = [num1];
      if (num2 !== null && !isNaN(num2)) candidates.push(num2);

      for (const val of candidates) {
        if (!isNaN(val) && val >= 1 && val <= 50) {
          if (maxYears === null || val > maxYears) {
            maxYears = val;
          }
        }
      }
    }
  }

  return maxYears;
}

/**
 * Extracts education degree keywords from resume text.
 */
function extractEducation(text) {
  if (!text) return [];
  const found = new Set();
  for (const deg of DEGREE_PATTERNS) {
    if (deg.regex.test(text)) {
      found.add(deg.name);
    }
  }
  return Array.from(found);
}

/**
 * Extracts certifications matching taxonomy list from resume text.
 */
function extractCertifications(text, certList) {
  if (!text || !Array.isArray(certList)) return [];
  const found = new Set();

  for (const cert of certList) {
    const terms = [cert.name, ...(cert.aliases || [])];
    for (const term of terms) {
      const pattern = buildSkillPattern(term);
      if (pattern.test(text)) {
        found.add(cert.name);
        break;
      }
    }
  }

  return Array.from(found);
}

/**
 * Pure rule-based function extracting candidate profile from resume text.
 * Strictly rule-based (no ML, no LLM, no outside services, no network).
 * Does NOT extract name, title, or location.
 *
 * @param {string} cleanedText Cleaned resume text
 * @param {object} taxonomy Skills taxonomy (defaults to skills.json)
 * @returns {object} { skills, experience, education, certifications }
 */
function extractCandidateProfile(cleanedText, taxonomy = defaultTaxonomy) {
  if (!cleanedText || typeof cleanedText !== "string") {
    return {
      skills: [],
      experience: null,
      education: [],
      certifications: [],
    };
  }

  const sections = parseResumeSections(cleanedText);

  // Sections where ambiguous skills are allowed to match (exact case only)
  const technicalSectionsText = [
    sections.Skills,
    sections.Experience,
    sections.Projects,
  ].filter(Boolean).join("\n");

  const projectSectionsText = [
    sections.Experience,
    sections.Projects,
  ].filter(Boolean).join("\n");

  const skillsFoundMap = new Map(); // canonicalName -> { skill, levelOfEvidence, sourceLocation, category }

  for (const entry of taxonomy.skills) {
    const isAmbiguous = Boolean(entry.ambiguous);
    const allTerms = [entry.name, ...(entry.aliases || [])];

    let matched = false;
    let inProjectSection = false;
    let matchedLocation = "Skills";

    for (const term of allTerms) {
      if (isAmbiguous) {
        // Ambiguous skills: exact case only, ONLY inside Skills, Projects, or Experience sections
        const ambPattern = buildAmbiguousSkillPattern(term);

        if (sections.Experience && ambPattern.test(sections.Experience)) {
          matched = true;
          inProjectSection = true;
          matchedLocation = "Experience";
          break;
        }
        if (sections.Projects && ambPattern.test(sections.Projects)) {
          matched = true;
          inProjectSection = true;
          matchedLocation = "Projects";
          break;
        }
        if (sections.Skills && ambPattern.test(sections.Skills)) {
          matched = true;
          matchedLocation = "Skills";
          break;
        }
      } else {
        // Non-ambiguous skills: case-insensitive word-boundary matching
        const pattern = buildSkillPattern(term);

        if (sections.Experience && pattern.test(sections.Experience)) {
          matched = true;
          inProjectSection = true;
          matchedLocation = "Experience";
          break;
        }
        if (sections.Projects && pattern.test(sections.Projects)) {
          matched = true;
          inProjectSection = true;
          matchedLocation = "Projects";
          break;
        }
        if (sections.Skills && pattern.test(sections.Skills)) {
          matched = true;
          matchedLocation = "Skills";
          break;
        }
        if (sections.Summary && pattern.test(sections.Summary)) {
          matched = true;
          matchedLocation = "Summary";
          break;
        }
        // Fallback for unsectioned resumes
        if (pattern.test(cleanedText)) {
          matched = true;
          matchedLocation = "Skills";
          break;
        }
      }
    }

    if (matched) {
      const levelOfEvidence = inProjectSection ? "shown_in_project" : "mentioned";
      skillsFoundMap.set(entry.name, {
        skill: entry.name,
        levelOfEvidence,
        sourceLocation: matchedLocation,
        category: entry.category,
      });
    }
  }

  const skills = Array.from(skillsFoundMap.values());

  // Experience: explicit statements only (or summary), largest plausible, else null
  const experienceYears = extractExperienceYears(cleanedText);

  // Education: degree keywords
  const education = extractEducation(cleanedText);

  // Certifications: matched against taxonomy list
  const certifications = extractCertifications(cleanedText, taxonomy.certifications || []);

  return {
    skills,
    experience: experienceYears,
    education,
    certifications,
  };
}

module.exports = {
  extractCandidateProfile,
  parseResumeSections,
  extractExperienceYears,
  extractEducation,
  extractCertifications,
};
