#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { makeZip, createScannedPdf } = require("../test/fixtures/fixtureGenerator");

function escapePdf(str) {
  return str.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function renderPdf(text, { linkAnnotationUrl = null } = {}) {
  const rawLines = text.split("\n");
  const lines = [];
  for (const l of rawLines) {
    const trimmed = l.trim();
    if (!trimmed) continue;
    for (let i = 0; i < trimmed.length; i += 90) {
      lines.push(trimmed.slice(i, i + 90));
    }
  }

  const streamLines = lines.map((line) => `(${escapePdf(line)}) Tj T*`);
  const content = `BT /F1 10 Tf 50 750 Td 12 TL\n` + streamLines.join("\n") + `\nET`;
  const streamLen = Buffer.byteLength(content);

  const header = "%PDF-1.4\n";
  const obj1 = "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n";
  const obj2 = "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n";

  if (!linkAnnotationUrl) {
    const obj3 = "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >> endobj\n";
    const obj4 = `4 0 obj << /Length ${streamLen} >> stream\n${content}\nendstream\nendobj\n`;
    const off1 = header.length;
    const off2 = off1 + obj1.length;
    const off3 = off2 + obj2.length;
    const off4 = off3 + obj3.length;
    const xrefOff = off4 + obj4.length;
    const pad10 = (n) => String(n).padStart(10, "0");
    const xref =
      "xref\n0 5\n" +
      "0000000000 65535 f \n" +
      `${pad10(off1)} 00000 n \n` +
      `${pad10(off2)} 00000 n \n` +
      `${pad10(off3)} 00000 n \n` +
      `${pad10(off4)} 00000 n \n` +
      `trailer << /Size 5 /Root 1 0 R >>\nstartxref\n${xrefOff}\n%%EOF`;
    return Buffer.from(header + obj1 + obj2 + obj3 + obj4 + xref);
  }

  const obj3 = "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Annots [5 0 R] >> endobj\n";
  const obj4 = `4 0 obj << /Length ${streamLen} >> stream\n${content}\nendstream\nendobj\n`;
  const obj5 = `5 0 obj << /Type /Annot /Subtype /Link /Rect [50 680 150 720] /A << /Type /Action /S /URI /URI (${escapePdf(linkAnnotationUrl)}) >> >> endobj\n`;

  const off1 = header.length;
  const off2 = off1 + obj1.length;
  const off3 = off2 + obj2.length;
  const off4 = off3 + obj3.length;
  const off5 = off4 + obj4.length;
  const xrefOff = off5 + obj5.length;

  const pad10 = (n) => String(n).padStart(10, "0");
  const xref =
    "xref\n0 6\n" +
    "0000000000 65535 f \n" +
    `${pad10(off1)} 00000 n \n` +
    `${pad10(off2)} 00000 n \n` +
    `${pad10(off3)} 00000 n \n` +
    `${pad10(off4)} 00000 n \n` +
    `${pad10(off5)} 00000 n \n` +
    `trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOff}\n%%EOF`;

  return Buffer.from(header + obj1 + obj2 + obj3 + obj4 + obj5 + xref);
}

function escapeXml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function renderDocx(text, { hyperlink = null } = {}) {
  const lines = text.split("\n").filter((l) => l.trim().length > 0);
  const bodyParagraphs = lines.map(
    (line) => `<w:p><w:r><w:t>${escapeXml(line)}</w:t></w:r></w:p>`
  );

  if (hyperlink) {
    bodyParagraphs.push(
      `<w:p><w:hyperlink r:id="rId2"><w:r><w:t>Project Portfolio</w:t></w:r></w:hyperlink></w:p>`
    );
  }

  const docRels = hyperlink
    ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(hyperlink)}" TargetMode="External"/></Relationships>`
    : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

  return makeZip([
    {
      name: "[Content_Types].xml",
      content:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    },
    {
      name: "_rels/.rels",
      content: docRels,
    },
    {
      name: "word/document.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${bodyParagraphs.join("")}</w:body></w:document>`,
    },
  ]);
}

/**
 * Builds definitions for 30 synthetic candidates:
 * - 15 core archetypes (5 roles * 3: strong, borderline, weak)
 * - 15 edge cases:
 *    - 2 no contact details
 *    - 2 experience not stated
 *    - 2 internal links (PDF annotation, DOCX hyperlink)
 *    - 1 scanned PDF
 *    - 2 ambiguous Spring season/idiom (prose)
 *    - 2 ambiguous Spring tech (Spring Framework / Spring Boot)
 *    - 3 cross-role IT
 *    - 1 combination edge case
 */
function getSyntheticCandidateDefinitions() {
  const defs = [
    // === 1. SailPoint Developer ===
    {
      idx: 1,
      format: "pdf",
      archetype: "sailpoint_strong",
      roleArea: "SailPoint",
      hasContact: true,
      hasLink: true,
      trueSkills: ["SailPoint", "SailPoint IdentityIQ", "SailPoint IdentityNow", "Java"],
      trueYears: 8,
      body: `Summary\nLead Identity Governance Architect with 8 years of experience designing enterprise IAM solutions.\n\nSkills\nSailPoint, SailPoint IdentityIQ, SailPoint IdentityNow, Java, Access Certification, Lifecycle Manager.\n\nExperience\nPrincipal Identity Engineer - Enterprise Systems (2016 - Present, 8 years)\nArchitected SailPoint IdentityIQ and IdentityNow deployments. Automated provisioning via Java connectors.`
    },
    {
      idx: 2,
      format: "docx",
      archetype: "sailpoint_borderline",
      roleArea: "SailPoint",
      hasContact: true,
      hasLink: false,
      trueSkills: ["SailPoint", "Java"],
      trueYears: 3,
      body: `Summary\nSecurity developer with 3 years of experience supporting SailPoint identity governance.\n\nSkills\nSailPoint, Java, SQL, Linux.\n\nExperience\nIAM Support Analyst (2021 - Present, 3 years)\nMaintained SailPoint integrations and wrote custom Java rules for identity workflows.`
    },
    {
      idx: 3,
      format: "pdf",
      archetype: "sailpoint_weak",
      roleArea: "SailPoint",
      hasContact: true,
      hasLink: false,
      trueSkills: ["HTML", "CSS", "JavaScript"],
      trueYears: 2,
      body: `Summary\nJunior Web Designer with 2 years of experience crafting responsive landing pages.\n\nSkills\nHTML, CSS, JavaScript, WordPress, Graphic Design.\n\nExperience\nFront End Web Assistant (2022 - Present, 2 years)\nBuilt custom WordPress templates and styled landing pages.`
    },

    // === 2. Salesforce Vlocity Developer ===
    {
      idx: 4,
      format: "docx",
      archetype: "vlocity_strong",
      roleArea: "Salesforce Vlocity",
      hasContact: true,
      hasLink: true,
      trueSkills: ["Salesforce Vlocity", "Salesforce OmniStudio", "Salesforce", "DataRaptor"],
      trueYears: 6,
      body: `Summary\nSenior Salesforce Vlocity and OmniStudio Lead with 6 years of CRM experience.\n\nSkills\nSalesforce Vlocity, Salesforce OmniStudio, Salesforce, DataRaptor, OmniScript, FlexCards, Apex.\n\nExperience\nLead Vlocity Consultant (2018 - Present, 6 years)\nDesigned telecommunications industry solutions using Salesforce Vlocity, OmniStudio, and DataRaptor procedures.`
    },
    {
      idx: 5,
      format: "pdf",
      archetype: "vlocity_borderline",
      roleArea: "Salesforce Vlocity",
      hasContact: true,
      hasLink: false,
      trueSkills: ["Salesforce", "DataRaptor"],
      trueYears: 2,
      body: `Summary\nSalesforce Developer with 2 years of experience in configuration and data transformations.\n\nSkills\nSalesforce, DataRaptor, SOQL, Process Builder.\n\nExperience\nSalesforce Specialist (2022 - Present, 2 years)\nCreated DataRaptor extracts and configured standard Salesforce objects.`
    },
    {
      idx: 6,
      format: "docx",
      archetype: "vlocity_weak",
      roleArea: "Salesforce Vlocity",
      hasContact: true,
      hasLink: false,
      trueSkills: ["PHP", "MySQL"],
      trueYears: 2,
      body: `Summary\nBackend developer with 2 years experience in legacy PHP web applications.\n\nSkills\nPHP, MySQL, Apache, jQuery.\n\nExperience\nWeb Programmer (2022 - Present, 2 years)\nMaintained LAMP stack ecommerce backends and MySQL schemas.`
    },

    // === 3. Salesforce Pardot Specialist ===
    {
      idx: 7,
      format: "pdf",
      archetype: "pardot_strong",
      roleArea: "Salesforce Pardot",
      hasContact: true,
      hasLink: true,
      trueSkills: ["Salesforce Pardot", "Salesforce", "Sales Cloud"],
      trueYears: 5,
      body: `Summary\nSenior B2B Marketing Automation Specialist with 5 years in Salesforce Pardot.\n\nSkills\nSalesforce Pardot, Salesforce, Sales Cloud, Engagement Studio, Drip Campaigns, Lead Scoring.\n\nExperience\nLead Pardot Consultant (2019 - Present, 5 years)\nEngineered B2B lead generation funnels and seamless Salesforce Pardot CRM sync.`
    },
    {
      idx: 8,
      format: "docx",
      archetype: "pardot_borderline",
      roleArea: "Salesforce Pardot",
      hasContact: true,
      hasLink: false,
      trueSkills: ["Salesforce"],
      trueYears: 1,
      body: `Summary\nJunior Salesforce Administrator with 1 year CRM experience.\n\nSkills\nSalesforce, Reports, Dashboards, Workflow Rules.\n\nExperience\nJunior CRM Administrator (2023 - Present, 1 year)\nAssisted sales and marketing teams with Salesforce list curation and dashboard reporting.`
    },
    {
      idx: 9,
      format: "pdf",
      archetype: "pardot_weak",
      roleArea: "Salesforce Pardot",
      hasContact: true,
      hasLink: false,
      trueSkills: [],
      trueYears: 3,
      body: `Summary\nCreative copywriter and content creator with 3 years of experience.\n\nSkills\nCopywriting, Content Strategy, Storytelling, Editorial Writing.\n\nExperience\nContent Writer (2021 - Present, 3 years)\nWrote articles and social posts for consumer lifestyle brands.`
    },

    // === 4. Salesforce Marketing Cloud Developer ===
    {
      idx: 10,
      format: "docx",
      archetype: "marketing_cloud_strong",
      roleArea: "Salesforce Marketing Cloud",
      hasContact: true,
      hasLink: true,
      trueSkills: ["Salesforce Marketing Cloud", "Marketing Cloud Personalization", "Salesforce"],
      trueYears: 7,
      body: `Summary\nSalesforce Marketing Cloud Architect with 7 years implementing multi-channel campaigns.\n\nSkills\nSalesforce Marketing Cloud, Marketing Cloud Personalization, Salesforce, AMPscript, Journey Builder, Automation Studio.\n\nExperience\nPrincipal SFMC Architect (2017 - Present, 7 years)\nDesigned enterprise customer journeys using Salesforce Marketing Cloud and real-time Marketing Cloud Personalization.`
    },
    {
      idx: 11,
      format: "pdf",
      archetype: "marketing_cloud_borderline",
      roleArea: "Salesforce Marketing Cloud",
      hasContact: true,
      hasLink: false,
      trueSkills: ["Salesforce"],
      trueYears: 2,
      body: `Summary\nEmail Campaign Coordinator with 2 years executing consumer newsletters in Salesforce.\n\nSkills\nSalesforce, Email Design, HTML Templates, Customer Segmentation.\n\nExperience\nEmail Operations Specialist (2022 - Present, 2 years)\nCreated marketing newsletters and monitored deliverability inside Salesforce.`
    },
    {
      idx: 12,
      format: "docx",
      archetype: "marketing_cloud_weak",
      roleArea: "Salesforce Marketing Cloud",
      hasContact: true,
      hasLink: false,
      trueSkills: [],
      trueYears: 4,
      body: `Summary\nAccounting Bookkeeper with 4 years managing financial ledgers and accounts payable.\n\nSkills\nBookkeeping, Financial Reporting, General Ledger, Accounts Payable, QuickBooks.\n\nExperience\nStaff Accountant (2020 - Present, 4 years)\nReconciled monthly bank accounts and calculated quarterly payroll taxes.`
    },

    // === 5. Data Scientist ===
    {
      idx: 13,
      format: "pdf",
      archetype: "data_scientist_strong",
      roleArea: "Data Scientist",
      hasContact: true,
      hasLink: true,
      trueSkills: ["Python", "Machine Learning", "Deep Learning", "Natural Language Processing", "SQL"],
      trueYears: 5,
      body: `Summary\nSenior Data Scientist with 5 years building predictive models and natural language solutions.\n\nSkills\nPython, Machine Learning, Deep Learning, Natural Language Processing, SQL, Pandas, Scikit-Learn, PyTorch, Model Evaluation.\n\nExperience\nLead AI Scientist (2019 - Present, 5 years)\nDeployed production Machine Learning models using Python and SQL. Fine-tuned NLP transformers for classification.`
    },
    {
      idx: 14,
      format: "docx",
      archetype: "data_scientist_borderline",
      roleArea: "Data Scientist",
      hasContact: true,
      hasLink: false,
      trueSkills: ["Python", "SQL"],
      trueYears: 2,
      body: `Summary\nJunior Data Analyst with 2 years querying databases and writing analytical scripts.\n\nSkills\nPython, SQL, Data Analysis, Excel, Tableau.\n\nExperience\nData Analyst (2022 - Present, 2 years)\nWrote SQL queries and automated reporting pipelines with Python.`
    },
    {
      idx: 15,
      format: "pdf",
      archetype: "data_scientist_weak",
      roleArea: "Data Scientist",
      hasContact: true,
      hasLink: false,
      trueSkills: [],
      trueYears: 2,
      body: `Summary\nManual QA Tester with 2 years of experience performing regression tests on web portals.\n\nSkills\nManual Testing, Test Cases, Bug Reporting, Jira.\n\nExperience\nSoftware Tester (2022 - Present, 2 years)\nDocumented defects in Jira and executed manual test scripts.`
    },

    // === 6. Edge Cases: No Contact Details ===
    {
      idx: 16,
      format: "pdf",
      archetype: "edge_no_contact",
      roleArea: "SailPoint",
      hasContact: false,
      hasLink: false,
      trueSkills: ["SailPoint", "Java"],
      trueYears: 5,
      body: `Summary\nExperienced Identity and Access Management Engineer with 5 years in SailPoint.\n\nSkills\nSailPoint, Java, Identity Management, Access Review.\n\nExperience\nIAM Engineer (2019 - Present, 5 years)\nBuilt custom SailPoint connectors and automated user lifecycle events.`
    },
    {
      idx: 17,
      format: "docx",
      archetype: "edge_no_contact",
      roleArea: "Data Scientist",
      hasContact: false,
      hasLink: false,
      trueSkills: ["Python", "SQL"],
      trueYears: 3,
      body: `Summary\nData science practitioner with 3 years of experience in numerical computing.\n\nSkills\nPython, SQL, Data Wrangling, Statistical Analysis.\n\nExperience\nAssociate Data Scientist (2021 - Present, 3 years)\nCreated data pipelines and evaluated statistical regressions.`
    },

    // === 7. Edge Cases: Experience Not Stated ===
    {
      idx: 18,
      format: "pdf",
      archetype: "edge_unstated_experience",
      roleArea: "SailPoint",
      hasContact: true,
      hasLink: false,
      trueSkills: ["SailPoint", "SailPoint IdentityIQ", "Java"],
      trueYears: null,
      body: `Summary\nSkilled Identity Architect with focus on governance rules.\n\nSkills\nSailPoint, SailPoint IdentityIQ, Java, Enterprise Security.\n\nExperience\nIdentity Specialist\nEngineered SailPoint IdentityIQ access certifications and custom Java event triggers.`
    },
    {
      idx: 19,
      format: "docx",
      archetype: "edge_unstated_experience",
      roleArea: "Salesforce Vlocity",
      hasContact: true,
      hasLink: false,
      trueSkills: ["Salesforce Vlocity", "Salesforce OmniStudio", "Salesforce"],
      trueYears: null,
      body: `Summary\nCertified OmniStudio Developer specializing in Vlocity implementations.\n\nSkills\nSalesforce Vlocity, Salesforce OmniStudio, Salesforce, Integration Procedures.\n\nExperience\nOmniStudio Consultant\nBuilt interactive OmniScript interfaces and configured Salesforce Vlocity digital portals.`
    },

    // === 8. Edge Cases: Internal Links ===
    {
      idx: 20,
      format: "pdf_link_annot",
      archetype: "edge_internal_links",
      roleArea: "SailPoint",
      hasContact: true,
      hasLink: true,
      trueSkills: ["SailPoint", "Java"],
      trueYears: 4,
      body: `Portfolio Link\n\nSummary\nIdentity Security Consultant with 4 years deploying SailPoint governance.\n\nSkills\nSailPoint, Java, Identity Management, Access Control.\n\nExperience\nSecurity Consultant (2020 - Present, 4 years)\nImplemented SailPoint identity governance architectures and custom Java rules.`
    },
    {
      idx: 21,
      format: "docx_hyperlink",
      archetype: "edge_internal_links",
      roleArea: "Data Scientist",
      hasContact: true,
      hasLink: true,
      trueSkills: ["Python", "Machine Learning"],
      trueYears: 3,
      body: `Summary\nMachine Learning practitioner with 3 years applying predictive models.\n\nSkills\nPython, Machine Learning, Data Modeling, Feature Engineering.\n\nExperience\nData Scientist (2021 - Present, 3 years)\nTrained Machine Learning models using Python scientific packages.`
    },

    // === 9. Edge Cases: Scanned PDF ===
    {
      idx: 22,
      format: "pdf_scanned",
      archetype: "edge_scanned_pdf",
      roleArea: "SailPoint",
      hasContact: false,
      hasLink: false,
      trueSkills: [],
      trueYears: null,
      body: ""
    },

    // === 10. Edge Cases: Ambiguous Spring in Prose ===
    {
      idx: 23,
      format: "pdf",
      archetype: "edge_spring_prose",
      roleArea: "Data Scientist",
      hasContact: true,
      hasLink: false,
      trueSkills: ["Python", "SQL"],
      trueYears: 3,
      body: `Summary\nData Engineer who graduated in the spring of 2021 and joined our firm during the early spring session.\n\nSkills\nPython, SQL, Data Pipelines, Database Administration.\n\nExperience\nData Operations Engineer (2021 - Present, 3 years)\nMaintained SQL databases and automated data transformations with Python.`
    },
    {
      idx: 24,
      format: "docx",
      archetype: "edge_spring_prose",
      roleArea: "Salesforce Pardot",
      hasContact: true,
      hasLink: false,
      trueSkills: ["Salesforce"],
      trueYears: 4,
      body: `Summary\nMarketing professional who used early roles as a springboard for career acceleration.\n\nSkills\nSalesforce, Digital Marketing, Campaign Strategy.\n\nExperience\nMarketing Associate (2020 - Present, 4 years)\nManaged corporate email distributions using Salesforce CRM tools.`
    },

    // === 11. Edge Cases: Ambiguous Spring in Tech ===
    {
      idx: 25,
      format: "docx",
      archetype: "edge_spring_tech",
      roleArea: "SailPoint",
      hasContact: true,
      hasLink: false,
      trueSkills: ["SailPoint", "Java", "Spring Framework"],
      trueYears: 5,
      body: `Summary\nJava and Enterprise Backend Engineer with 5 years experience.\n\nSkills\nSailPoint, Java, Spring Framework, Hibernate, REST APIs.\n\nExperience\nBackend Engineer (2019 - Present, 5 years)\nDeveloped backend microservices using Java and Spring Framework integrated with SailPoint.`
    },
    {
      idx: 26,
      format: "pdf",
      archetype: "edge_spring_tech",
      roleArea: "SailPoint",
      hasContact: true,
      hasLink: false,
      trueSkills: ["Java", "Spring Framework"],
      trueYears: 4,
      body: `Summary\nFull Stack Java Engineer with 4 years building web backends.\n\nSkills\nJava, Spring Boot, Spring MVC, RESTful APIs, MySQL.\n\nExperience\nSoftware Developer (2020 - Present, 4 years)\nDesigned robust Spring Boot microservices with Spring MVC controllers.`
    },

    // === 12. Edge Cases: Cross-role IT ===
    {
      idx: 27,
      format: "docx",
      archetype: "cross_role_it",
      roleArea: "General IT",
      hasContact: true,
      hasLink: true,
      trueSkills: ["Node.js", "React", "Docker", "PostgreSQL"],
      trueYears: 5,
      body: `Summary\nFull Stack Developer with 5 years designing responsive web applications.\n\nSkills\nNode.js, React, Docker, PostgreSQL, REST APIs.\n\nExperience\nFull Stack Engineer (2019 - Present, 5 years)\nBuilt scalable full stack services with Node.js and React.`
    },
    {
      idx: 28,
      format: "pdf",
      archetype: "cross_role_it",
      roleArea: "General IT",
      hasContact: true,
      hasLink: false,
      trueSkills: ["Amazon Web Services", "Kubernetes", "Docker"],
      trueYears: 6,
      body: `Summary\nCloud Infrastructure and DevOps Engineer with 6 years experience.\n\nSkills\nAmazon Web Services, Kubernetes, Docker, CI/CD.\n\nExperience\nLead DevOps Engineer (2018 - Present, 6 years)\nManaged AWS cloud infrastructure and automated Kubernetes deployments.`
    },
    {
      idx: 29,
      format: "docx",
      archetype: "cross_role_it",
      roleArea: "General IT",
      hasContact: true,
      hasLink: false,
      trueSkills: ["SQL", "MySQL"],
      trueYears: 7,
      body: `Summary\nDatabase Administrator with 7 years ensuring high availability.\n\nSkills\nSQL, MySQL, Performance Tuning, Backup Recovery.\n\nExperience\nSenior DBA (2017 - Present, 7 years)\nOptimized SQL queries and configured MySQL database replication.`
    },

    // === 13. Edge Cases: Combination ===
    {
      idx: 30,
      format: "pdf_link_annot",
      archetype: "edge_combination",
      roleArea: "SailPoint",
      hasContact: true,
      hasLink: true,
      trueSkills: ["SailPoint", "Java", "Spring Framework"],
      trueYears: null,
      body: `Portfolio Link\n\nSummary\nEnterprise IAM architect specializing in Java and SailPoint solutions.\n\nSkills\nSailPoint, Java, Spring Framework, REST APIs, IAM.\n\nExperience\nIAM Senior Consultant\nDesigned custom SailPoint identity pipelines backed by Spring Framework microservices.`
    },
  ];

  return defs.map((d) => {
    const pad = String(d.idx).padStart(2, "0");
    const id = `synth_${pad}`;
    const name = `Candidate ${pad}`;
    const email = `synth${pad}@example.com`;
    const phone = `+9198765431${pad}`;
    const linkUrl = `https://example.com/portfolio${pad}`;

    const contact = d.hasContact ? { email, phone } : null;
    const trueLinks = d.hasLink ? [linkUrl] : [];

    let text = "";
    if (d.format !== "pdf_scanned") {
      let headerText = `${name}\n`;
      if (d.hasContact) {
        headerText += `Email: ${email}\nPhone: ${phone}\n`;
      }
      if (d.hasLink && d.format !== "pdf_link_annot" && d.format !== "docx_hyperlink") {
        headerText += `Portfolio: ${linkUrl}\n`;
      }
      headerText += `\n`;
      text = headerText + d.body;
    }

    return {
      id,
      name,
      format: d.format,
      archetype: d.archetype,
      roleArea: d.roleArea,
      contact,
      trueSkills: d.trueSkills,
      trueYears: d.trueYears,
      trueLinks,
      text,
    };
  });
}

async function buildSyntheticPack(options = {}, { logger = console } = {}) {
  const outDir =
    options.outDir || path.join(__dirname, "..", "local-samples", "synthetic");

  fs.mkdirSync(outDir, { recursive: true });

  const defs = getSyntheticCandidateDefinitions();
  const answerKeyRows = [
    ["filename", "true_skills", "true_experience_years", "true_links_count", "archetype", "role_area"].join(","),
  ];

  const generatedFiles = [];

  for (const def of defs) {
    let extension = "pdf";
    let fileBuffer;

    if (def.format === "pdf") {
      extension = "pdf";
      fileBuffer = renderPdf(def.text);
    } else if (def.format === "docx") {
      extension = "docx";
      fileBuffer = renderDocx(def.text);
    } else if (def.format === "pdf_link_annot") {
      extension = "pdf";
      fileBuffer = renderPdf(def.text, { linkAnnotationUrl: def.trueLinks[0] || "https://example.com/portfolio" });
    } else if (def.format === "docx_hyperlink") {
      extension = "docx";
      fileBuffer = renderDocx(def.text, { hyperlink: def.trueLinks[0] || "https://example.com/portfolio" });
    } else if (def.format === "pdf_scanned") {
      extension = "pdf";
      fileBuffer = createScannedPdf();
    }

    const fileName = `${def.id}.${extension}`;
    const filePath = path.join(outDir, fileName);
    fs.writeFileSync(filePath, fileBuffer);

    generatedFiles.push({
      id: def.id,
      fileName,
      filePath,
      format: extension,
      archetype: def.archetype,
      roleArea: def.roleArea,
      trueSkills: def.trueSkills,
      trueYears: def.trueYears,
      trueLinks: def.trueLinks,
    });

    const skillsStr = def.trueSkills.join("|");
    const yearsStr = def.trueYears !== null && def.trueYears !== undefined ? String(def.trueYears) : "";
    const linksCountStr = String(def.trueLinks.length);

    answerKeyRows.push(
      [
        fileName,
        `"${skillsStr}"`,
        yearsStr,
        linksCountStr,
        def.archetype,
        def.roleArea,
      ].join(",")
    );
  }

  const answerKeyPath = path.join(outDir, "answer-key.csv");
  fs.writeFileSync(answerKeyPath, answerKeyRows.join("\n") + "\n", "utf8");

  logger.log(`Synthetic pack build complete: generated ${defs.length} files in ${outDir}`);
  logger.log(`Answer key saved to ${answerKeyPath}`);

  return {
    count: defs.length,
    outDir,
    answerKeyPath,
    generatedFiles,
  };
}

if (require.main === module) {
  buildSyntheticPack().catch((err) => {
    console.error("Error building synthetic pack:", err);
    process.exit(1);
  });
}

module.exports = {
  buildSyntheticPack,
  getSyntheticCandidateDefinitions,
};
