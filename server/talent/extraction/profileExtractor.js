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
    name: "Learning",
    regex: /^(?:currently\s+learning|planning\s+to\s+learn|courses\s+in\s+progress|learning|future\s+learning|to\s+learn|areas\s+of\s+interest|interests|hobbies)\b[:\s-]*$/i,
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
    Learning: [],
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
    // Item 2: recognized role/years, in the field, and on technology patterns
    /(?:developer|engineer|consultant|manager|analyst|architect|specialist|lead|administrator|director|officer|programmer|practitioner|coder|designer|scientist|tester|qa|devops|admin|support|technician|leader)\s*,\s*(\d{1,2}(?:\.\d+)?)\+?\s*(?:years?|yrs?)\b/gi,
    /(\d{1,2}(?:\.\d+)?)\+?\s*(?:years?|yrs?)\s+in\s+the\s+field\b/gi,
    /(\d{1,2}(?:\.\d+)?)\+?\s*(?:years?|yrs?)\s+on\s+[a-zA-Z0-9\s/-]{2,35}/gi,
    /(?:with|having)\s+(\d{1,2}(?:\.\d+)?)\+?\s*(?:years?|yrs?)\s+in\b/gi,
  ];

  let maxYears = null;

  for (const pat of patterns) {
    let match;
    pat.lastIndex = 0;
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

const MONTHS_LOOKUP = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
  apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10,
  nov: 11, november: 11, dec: 12, december: 12
};

function parseDateMonths(monthStr, yearStr) {
  const y = parseInt(yearStr, 10);
  let m = 6;
  if (monthStr) {
    const clean = monthStr.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (MONTHS_LOOKUP[clean]) {
      m = MONTHS_LOOKUP[clean];
    } else {
      const num = parseInt(clean, 10);
      if (num >= 1 && num <= 12) m = num;
    }
  }
  return y * 12 + (m - 1);
}

/**
 * Computes total experience from employment date ranges when no total is stated.
 * Merges overlapping or contiguous ranges.
 */
function extractExperienceFromDates(text, sections = null) {
  if (!text || typeof text !== "string") return null;

  let targetText = "";
  if (sections) {
    targetText = [sections.Experience, sections.Projects].filter(Boolean).join("\n");
  }
  if (!targetText.trim()) {
    // Fall back to text excluding Education / Academic sections
    targetText = text.split(/\b(?:education|academic)\b/i)[0] || text;
  }

  const monthNames = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
  const datePart = `(?:(\\b(?:${monthNames})\\b|\\b\\d{1,2}\\/)?\\s*(\\b(?:19|20)\\d{2}\\b))`;
  const endPart = `(?:(?:(\\b(?:${monthNames})\\b|\\b\\d{1,2}\\/)?\\s*(\\b(?:19|20)\\d{2}\\b))|\\b(present|current|now|till\\s+date|ongoing)\\b)`;
  const rangeRegex = new RegExp(`${datePart}\\s*(?:-|–|—|to)\\s*${endPart}`, "gi");

  let match;
  const ranges = [];
  while ((match = rangeRegex.exec(targetText)) !== null) {
    const startM = match[1];
    const startY = match[2];
    const endM = match[3];
    const endY = match[4];
    const isPresent = Boolean(match[5]);

    const startTotal = parseDateMonths(startM, startY);
    let endTotal;
    if (isPresent) {
      endTotal = 2026 * 12 + 10; // Late 2026 reference
    } else if (endY) {
      endTotal = parseDateMonths(endM, endY);
    } else {
      continue;
    }

    if (endTotal >= startTotal) {
      ranges.push({ start: startTotal, end: endTotal + 1 });
    }
  }

  if (ranges.length === 0) return null;

  ranges.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const range of ranges) {
    if (!merged.length || range.start > merged[merged.length - 1].end) {
      merged.push({ start: range.start, end: range.end });
    } else {
      merged[merged.length - 1].end = Math.max(merged[merged.length - 1].end, range.end);
    }
  }

  const totalMonths = merged.reduce((sum, r) => sum + (r.end - r.start), 0);
  const totalYears = Math.round((totalMonths / 12) * 10) / 10;
  return totalYears > 0 ? totalYears : null;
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

  const hasRecognizedSections = Boolean(
    (sections.Skills && sections.Skills.trim()) ||
    (sections.Experience && sections.Experience.trim()) ||
    (sections.Projects && sections.Projects.trim()) ||
    (sections.Education && sections.Education.trim()) ||
    (sections.Certifications && sections.Certifications.trim()) ||
    (sections.Learning && sections.Learning.trim()) ||
    (sections.Summary && sections.Summary.trim())
  );

  const skillsFoundMap = new Map(); // canonicalName -> { skill, levelOfEvidence, sourceLocation, category }
  const learningSkillsMap = new Map();

  const LEARNING_PREFIX_REGEX = /(?:currently\s+studying|studying|currently\s+learning|learning|planning\s+to\s+learn|courses?\s+in\s+progress|areas?\s+of\s+interest|interests?|training\s+in|transitioning\s+to)/i;

  for (const entry of taxonomy.skills) {
    const isAmbiguous = Boolean(entry.ambiguous);
    const allTerms = [entry.name, ...(entry.aliases || [])];

    let matched = false;
    let inProjectSection = false;
    let matchedLocation = "Skills";
    let matchedLearning = false;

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
        if (sections.Learning && ambPattern.test(sections.Learning)) {
          matchedLearning = true;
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

        // Check if mentioned in Summary
        if (sections.Summary && pattern.test(sections.Summary)) {
          // Check if the mention in Summary is qualified as learning/studying
          const sentences = sections.Summary.split(/[.\n]+/);
          let inLearningClause = false;
          for (const s of sentences) {
            if (pattern.test(s) && LEARNING_PREFIX_REGEX.test(s)) {
              inLearningClause = true;
              break;
            }
          }
          if (inLearningClause) {
            matchedLearning = true;
          } else {
            matched = true;
            matchedLocation = "Summary";
            break;
          }
        }

        // Check Header or Other (e.g. 2-column or unusual headings like Technical Proficiencies)
        if (sections.Header && pattern.test(sections.Header)) {
          matched = true;
          matchedLocation = "Skills";
          break;
        }
        if (sections.Other && pattern.test(sections.Other)) {
          matched = true;
          matchedLocation = "Skills";
          break;
        }

        // Check Learning section
        if (sections.Learning && pattern.test(sections.Learning)) {
          matchedLearning = true;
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
    } else if (matchedLearning) {
      learningSkillsMap.set(entry.name, {
        skill: entry.name,
        levelOfEvidence: "learning_only",
        sourceLocation: "Learning",
        category: entry.category,
      });
    }
  }

  const skills = Array.from(skillsFoundMap.values());
  const learningSkills = Array.from(learningSkillsMap.values());

  // Experience: explicit statements first; fall back to date ranges
  const statedYears = extractExperienceYears(cleanedText);
  const datesYears = extractExperienceFromDates(cleanedText, sections);

  let finalExperience = null;
  let experienceSource = null;
  let experienceDiscrepancy = null;

  if (statedYears !== null) {
    finalExperience = statedYears;
    experienceSource = "stated";
    if (datesYears !== null && Math.abs(statedYears - datesYears) > 2) {
      experienceDiscrepancy = {
        stated: statedYears,
        fromDates: datesYears,
        diff: Math.round(Math.abs(statedYears - datesYears) * 10) / 10,
      };
    }
  } else if (datesYears !== null && datesYears > 0) {
    finalExperience = datesYears;
    experienceSource = "from dates";
  }

  // Education: degree keywords
  const education = extractEducation(cleanedText);

  // Certifications: matched against taxonomy list
  const certifications = extractCertifications(cleanedText, taxonomy.certifications || []);

  return {
    skills,
    learningSkills,
    experience: finalExperience,
    experienceSource,
    experienceDiscrepancy,
    education,
    certifications,
  };
}

module.exports = {
  extractCandidateProfile,
  parseResumeSections,
  extractExperienceYears,
  extractExperienceFromDates,
  extractEducation,
  extractCertifications,
};

