const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const dns = require("node:dns");
const { DatabaseSync } = require("node:sqlite");

const {
  sanitizeAndClassifyUrl,
  findUrlsInPlainText,
  extractLinks,
  MAX_LINKS_PER_RESUME,
  MAX_URL_LENGTH,
} = require("../../server/talent/extraction/linkExtractor");
const { extractResumeText } = require("../../server/talent/extraction");
const { SqliteTalentRepository } = require("../../server/talent/repository/sqliteTalentRepository");
const { InMemoryTalentRepository } = require("../../server/talent/repository/inMemoryTalentRepository");
const { runMigrations } = require("../../server/talent/db/migrator");
const fixtures = require("../fixtures/fixtureGenerator");

// 1. Plain Text URL Extraction & Punctuation Stripping
test("Link Extractor - Plain Text Bare and HTTPS Links with Trailing Punctuation", () => {
  const text = `
    Find me on LinkedIn: linkedin.com/in/rohit-sharma. Also check my project at:
    https://github.com/rohit/cache-engine, and personal website: www.rohitsharma.dev;
    Follow (twitter.com/rohit)! And another repo: "github.com/rohit/distributed-kv".
  `;

  const found = findUrlsInPlainText(text);
  const cleaned = extractLinks({ text });

  const urls = cleaned.map((l) => l.url);
  assert.ok(urls.includes("https://linkedin.com/in/rohit-sharma"));
  assert.ok(urls.includes("https://github.com/rohit/cache-engine"));
  assert.ok(urls.includes("https://www.rohitsharma.dev"));
  assert.ok(urls.includes("https://twitter.com/rohit"));
  assert.ok(urls.includes("https://github.com/rohit/distributed-kv"));

  // Check no trailing punctuation
  for (const u of urls) {
    assert.ok(!/[.,;:!?"')\]]$/.test(u), `URL ${u} should not have trailing punctuation`);
  }
});

test("Link Extractor - Bare Non-Platform Tokens (ASP.NET, Socket.io, Node.js) Rejected; Valid Paths and www. Accepted", () => {
  // Part A1: Bare tokens without scheme, www., or slash are rejected unless they are known platform hosts
  const textWithLibraries = `
    Technical Skills:
    Proficient in ASP.NET, VB.NET, C#/.NET, Socket.io, Three.js, Node.js, Next.js, and Chart.js.
    Check my code at github.com/test-user and portfolio at www.test-portfolio.com.
    Also official docs at https://socket.io for reference.
  `;

  const cleaned = extractLinks({ text: textWithLibraries });
  const urls = cleaned.map((l) => l.url);

  // False positives MUST NOT be extracted as links
  assert.ok(!urls.some((u) => u.includes("asp.net")), "ASP.NET must not produce a link");
  assert.ok(!urls.some((u) => u.includes("vb.net")), "VB.NET must not produce a link");
  assert.ok(!urls.some((u) => u.includes("socket.io") && !u.startsWith("https://")), "Bare Socket.io must not produce a link");
  assert.ok(!urls.some((u) => u.includes("three.js")), "Three.js must not produce a link");
  assert.ok(!urls.some((u) => u.includes("node.js")), "Node.js must not produce a link");
  assert.ok(!urls.some((u) => u.includes("chart.js")), "Chart.js must not produce a link");
  assert.ok(!urls.some((u) => u.includes("c#")), "C#/.NET must not produce a link");

  // Valid links MUST still be extracted
  assert.ok(urls.includes("https://github.com/test-user"), "github.com/test-user with path slash must be extracted");
  assert.ok(urls.includes("https://www.test-portfolio.com"), "www.test-portfolio.com with www. prefix must be extracted");
  assert.ok(urls.includes("https://socket.io"), "Explicit https://socket.io must be extracted");
});

test("Link Extractor - Long URL Wrapped Across Lines in Plain Text vs Intact in Annotation", () => {
  // Part A2: Plain text wrap splits URL across whitespace boundaries
  const wrappedText = `
    Profile:
    https://www.linkedin.com/in/very-long-candidate-name-with-many-details-
    and-more-path
  `;
  const plainLinks = extractLinks({ text: wrappedText });
  // In plain text, line wrap splits the token
  assert.ok(!plainLinks.some((l) => l.url === "https://www.linkedin.com/in/very-long-candidate-name-with-many-details-and-more-path"));

  // In document annotations, the full intact URL is preserved
  const intactUrl = "https://www.linkedin.com/in/very-long-candidate-name-with-many-details-and-more-path";
  const annotatedLinks = extractLinks({
    text: wrappedText,
    rawLinks: [{ url: intactUrl, source: "pdf_annotation" }],
  });
  assert.ok(annotatedLinks.some((l) => l.url === intactUrl), "Annotation pass must preserve full unbroken URL");
});

test("Link Extractor - Email Addresses like test@github.com NEVER Produce a Link", () => {
  const text = `
    Contact me at test@github.com, dev@linkedin.com, or user@example.org.
    My personal address is john.doe@company.co.in.
  `;

  const found = findUrlsInPlainText(text);
  assert.equal(found.length, 0, "No URLs should be extracted from email addresses");

  const cleaned = extractLinks({ text });
  assert.equal(cleaned.length, 0, "Extracted links should be empty for email-only text");
});

// 2. Safety and Sanitization Checks
test("Link Extractor - Rejects Unsafe Schemes, Credentials, IP Hosts, Localhost, and Overlong URLs", () => {
  // Disallowed schemes
  assert.equal(sanitizeAndClassifyUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeAndClassifyUrl("data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=="), null);
  assert.equal(sanitizeAndClassifyUrl("file:///etc/passwd"), null);
  assert.equal(sanitizeAndClassifyUrl("mailto:applicant@example.com"), null);
  assert.equal(sanitizeAndClassifyUrl("tel:+919876543210"), null);

  // Credentials in URL
  assert.equal(sanitizeAndClassifyUrl("https://admin:secret@github.com/myrepo"), null);
  assert.equal(sanitizeAndClassifyUrl("https://user@linkedin.com/in/user"), null);

  // IP hosts and localhost
  assert.equal(sanitizeAndClassifyUrl("http://localhost:8080/profile"), null);
  assert.equal(sanitizeAndClassifyUrl("http://127.0.0.1/admin"), null);
  assert.equal(sanitizeAndClassifyUrl("http://192.168.1.1/router"), null);
  assert.equal(sanitizeAndClassifyUrl("http://10.0.0.1:3000/app"), null);

  // Over-long URLs (> 300 characters)
  const longUrl = "https://example.com/profile/" + "a".repeat(320);
  assert.equal(sanitizeAndClassifyUrl(longUrl), null);
});

test("Link Extractor - Strips Tracking Parameters and Fragments, Normalizes Trailing Slashes", () => {
  const dirtyUrl = "https://linkedin.com/in/aditi-rao?utm_source=share&utm_medium=member_desktop&utm_campaign=share_via&fbclid=IwAR123&trk=public_profile#experience";
  const result = sanitizeAndClassifyUrl(dirtyUrl);

  assert.ok(result);
  assert.equal(result.url, "https://linkedin.com/in/aditi-rao");
  assert.equal(result.platform, "linkedin");
  assert.equal(result.kind, "profile");
  assert.equal(result.handle, "aditi-rao");

  // Trailing slash removal
  const slashUrl = "https://github.com/aditirao/";
  const slashResult = sanitizeAndClassifyUrl(slashUrl);
  assert.equal(slashResult.url, "https://github.com/aditirao");
  assert.equal(slashResult.handle, "aditirao");
});

test("Link Extractor - Shortened Links Classified as 'other' and Never Followed", () => {
  const shortUrls = [
    "https://bit.ly/3xResume",
    "https://lnkd.in/eAbc123",
    "https://tinyurl.com/cv456",
    "https://t.co/short789",
  ];

  for (const u of shortUrls) {
    const res = sanitizeAndClassifyUrl(u);
    assert.ok(res, `Shortened URL ${u} should be allowed`);
    assert.equal(res.kind, "other", `Shortened URL ${u} must be classified as 'other'`);
    assert.equal(res.platform, "website");
  }
});

// 3. Classification by Host
test("Link Extractor - GitHub Profile vs Project Repository Classification", () => {
  // User profile: github.com/<user>
  const profileRes = sanitizeAndClassifyUrl("https://github.com/torvalds");
  assert.ok(profileRes);
  assert.equal(profileRes.platform, "github");
  assert.equal(profileRes.kind, "profile");
  assert.equal(profileRes.handle, "torvalds");

  // Project repository: github.com/<user>/<repo>
  const projectRes = sanitizeAndClassifyUrl("https://github.com/torvalds/linux");
  assert.ok(projectRes);
  assert.equal(projectRes.platform, "github");
  assert.equal(projectRes.kind, "project");
  assert.equal(projectRes.handle, "torvalds");

  // Subpath / tree / blob remains project
  const subprojectRes = sanitizeAndClassifyUrl("https://github.com/torvalds/linux/tree/master/kernel");
  assert.ok(subprojectRes);
  assert.equal(subprojectRes.platform, "github");
  assert.equal(subprojectRes.kind, "project");
  assert.equal(subprojectRes.handle, "torvalds");
});

test("Link Extractor - LinkedIn Profile vs Company and Public Profile Classification", () => {
  const profileRes = sanitizeAndClassifyUrl("https://linkedin.com/in/satyanadella");
  assert.equal(profileRes.platform, "linkedin");
  assert.equal(profileRes.kind, "profile");
  assert.equal(profileRes.handle, "satyanadella");

  const companyRes = sanitizeAndClassifyUrl("https://linkedin.com/company/microsoft");
  assert.equal(companyRes.platform, "linkedin");
  assert.equal(companyRes.kind, "other");
  assert.equal(companyRes.handle, null);

  const pubRes = sanitizeAndClassifyUrl("https://linkedin.com/pub/some-user/1/2/3");
  assert.equal(pubRes.platform, "linkedin");
  assert.equal(pubRes.kind, "other");
  assert.equal(pubRes.handle, null);
});

test("Link Extractor - Caps Extracted Links at 25 per Resume", () => {
  const rawLinks = [];
  for (let i = 1; i <= 35; i++) {
    rawLinks.push({ url: `https://github.com/developer/project-${i}`, source: "text" });
  }

  const extracted = extractLinks({ rawLinks });
  assert.equal(extracted.length, MAX_LINKS_PER_RESUME);
  assert.equal(extracted.length, 25);
});

// 4. Document Annotations Extraction (PDF & DOCX)
test("Document Extraction - PDF with Link Annotation Extracts URL When Visible Text Says Only 'LinkedIn'", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-link-pdf-"));
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  runMigrations(db);
  const repo = new SqliteTalentRepository(db);

  const cand = repo.createCandidate({ name: "Annotated PDF Applicant", email: "pdf.annot@example.com" });
  const pdfPath = path.join(tempDir, "annot.pdf");
  const linkedInUrl = "https://www.linkedin.com/in/suraj-sharma";
  fs.writeFileSync(pdfPath, fixtures.createPdfWithLinkAnnotation(linkedInUrl));

  const resume = repo.createResume({
    candidateId: cand.id,
    originalFilename: "annot.pdf",
    safeFilename: "annot.pdf",
    storagePath: pdfPath,
    mimeType: "application/pdf",
    fileSizeBytes: fs.statSync(pdfPath).size,
    sha256: "a".repeat(64),
    processingStatus: "Uploaded",
  });

  const res = await extractResumeText(resume.id, { repository: repo, leadsDir: tempDir });
  assert.equal(res.status, "Extracted");

  const links = repo.listCandidateLinks(cand.id);
  assert.equal(links.length, 1);
  assert.equal(links[0].platform, "linkedin");
  assert.equal(links[0].kind, "profile");
  assert.equal(links[0].handle, "suraj-sharma");
  assert.equal(links[0].source, "pdf_annotation");

  // Verify visible text does NOT contain the URL, only "LinkedIn"
  const updatedResume = repo.getResumeById(resume.id);
  assert.ok(!updatedResume.extractedText.includes("https://www.linkedin.com/in/suraj-sharma"));
  assert.ok(updatedResume.extractedText.includes("LinkedIn"));

  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("Document Extraction - DOCX with Hyperlink Extracts URL When Visible Text Says 'Portfolio'", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-link-docx-"));
  const repo = new InMemoryTalentRepository();

  const cand = repo.createCandidate({ name: "Hyperlink DOCX Applicant", email: "docx.hyper@example.com" });
  const docxPath = path.join(tempDir, "hyper.docx");
  const portfolioUrl = "https://portfolio.example.com/mywork";
  fs.writeFileSync(docxPath, fixtures.createDocxWithHyperlink(portfolioUrl));

  const resume = repo.createResume({
    candidateId: cand.id,
    originalFilename: "hyper.docx",
    safeFilename: "hyper.docx",
    storagePath: docxPath,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    fileSizeBytes: fs.statSync(docxPath).size,
    sha256: "b".repeat(64),
    processingStatus: "Uploaded",
  });

  const res = await extractResumeText(resume.id, { repository: repo, leadsDir: tempDir });
  assert.equal(res.status, "Extracted");

  const links = repo.listCandidateLinks(cand.id);
  assert.equal(links.length, 1);
  assert.equal(links[0].platform, "website");
  assert.equal(links[0].kind, "other");
  assert.equal(links[0].url, "https://portfolio.example.com/mywork");
  assert.equal(links[0].source, "docx_hyperlink");

  fs.rmSync(tempDir, { recursive: true, force: true });
});

// 5. Deduplication, Idempotency, and Cross-Candidate Shared Links
test("Extraction Pipeline - Duplicate Links in Text and Annotation Stored Once, Re-Extraction Is Idempotent", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-link-dedup-"));
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  runMigrations(db);
  const repo = new SqliteTalentRepository(db);

  const cand = repo.createCandidate({ name: "Dedup Candidate", email: "dedup@example.com" });
  const pdfPath = path.join(tempDir, "dedup.pdf");
  const testUrl = "https://www.linkedin.com/in/suraj-sharma";
  fs.writeFileSync(pdfPath, fixtures.createPdfWithLinkAnnotation(testUrl));

  const resume = repo.createResume({
    candidateId: cand.id,
    originalFilename: "dedup.pdf",
    safeFilename: "dedup.pdf",
    storagePath: pdfPath,
    mimeType: "application/pdf",
    fileSizeBytes: fs.statSync(pdfPath).size,
    sha256: "c".repeat(64),
    processingStatus: "Uploaded",
  });

  // 1. Initial extraction
  const res1 = await extractResumeText(resume.id, { repository: repo, leadsDir: tempDir });
  assert.equal(res1.status, "Extracted");
  const links1 = repo.listCandidateLinks(cand.id);
  assert.equal(links1.length, 1);

  // 2. Re-extraction should not create duplicate candidate_links rows
  // Set resume back to Uploaded to simulate re-running
  repo.updateResume(resume.id, { processingStatus: "Uploaded" }, "tester");
  const res2 = await extractResumeText(resume.id, { repository: repo, leadsDir: tempDir });
  assert.equal(res2.status, "Extracted");

  const links2 = repo.listCandidateLinks(cand.id);
  assert.equal(links2.length, 1, "Candidate links must not duplicate on re-extraction");

  // Verify extraction history has links_found count and NEVER URLs
  const fetchedResume = repo.getResumeById(resume.id);
  for (const h of fetchedResume.extractionHistory) {
    if (h.links_found !== undefined) {
      assert.equal(h.links_found, 1);
    }
    assert.ok(!JSON.stringify(h).includes("linkedin.com"));
  }

  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test("Extraction Pipeline - Shared URL Across Different Candidates Does NOT Merge and Writes Audit Entry", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-link-shared-"));
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  runMigrations(db);
  const repo = new SqliteTalentRepository(db);

  const sharedGithub = "https://github.com/shared-portfolio-lab";

  // Candidate 1 uploads resume with shared link
  const cand1 = repo.createCandidate({ name: "First Collaborator", email: "collab1@example.com" });
  const docx1 = path.join(tempDir, "res1.docx");
  fs.writeFileSync(docx1, fixtures.createDocxWithHyperlink(sharedGithub));

  const resume1 = repo.createResume({
    candidateId: cand1.id,
    originalFilename: "res1.docx",
    safeFilename: "res1.docx",
    storagePath: docx1,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    fileSizeBytes: fs.statSync(docx1).size,
    sha256: "d".repeat(64),
    processingStatus: "Uploaded",
  });
  await extractResumeText(resume1.id, { repository: repo, leadsDir: tempDir });

  // Candidate 2 uploads resume with same shared link
  const cand2 = repo.createCandidate({ name: "Second Collaborator", email: "collab2@example.com" });
  const docx2 = path.join(tempDir, "res2.docx");
  fs.writeFileSync(docx2, fixtures.createDocxWithHyperlink(sharedGithub));

  const resume2 = repo.createResume({
    candidateId: cand2.id,
    originalFilename: "res2.docx",
    safeFilename: "res2.docx",
    storagePath: docx2,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    fileSizeBytes: fs.statSync(docx2).size,
    sha256: "e".repeat(64),
    processingStatus: "Uploaded",
  });
  await extractResumeText(resume2.id, { repository: repo, leadsDir: tempDir });

  // Verify candidates remain two separate entities (NOT merged)
  const fetchedCand1 = repo.getCandidateById(cand1.id);
  const fetchedCand2 = repo.getCandidateById(cand2.id);
  assert.ok(fetchedCand1);
  assert.ok(fetchedCand2);
  assert.notEqual(fetchedCand1.id, fetchedCand2.id);

  // Both have the link recorded for their respective profile
  const links1 = repo.listCandidateLinks(cand1.id);
  const links2 = repo.listCandidateLinks(cand2.id);
  assert.equal(links1.length, 1);
  assert.equal(links2.length, 1);
  assert.equal(links1[0].url, sharedGithub);
  assert.equal(links2[0].url, sharedGithub);

  // Check audit entry for "shared_profile_link" with both candidate IDs only
  const audits = repo.listAuditEntries({ entityType: "Candidate" });
  const sharedAudit = audits.find((a) => a.action === "shared_profile_link");
  assert.ok(sharedAudit, "An audit entry with action 'shared_profile_link' must be created");
  assert.deepEqual(sharedAudit.changes, {
    candidateId: cand2.id,
    otherCandidateId: cand1.id,
    platform: "github",
  });

  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

// 6. Offline Safety Test (B7 Rule: links stored, never fetched)
test("Offline Safety Test - Extraction Pipeline Makes Zero Outbound Network Calls", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent-offline-test-"));
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  runMigrations(db);
  const repo = new SqliteTalentRepository(db);

  // Preserve original networking primitives
  const origFetch = global.fetch;
  const origHttpRequest = http.request;
  const origHttpGet = http.get;
  const origHttpsRequest = https.request;
  const origHttpsGet = https.get;
  const origNetConnect = net.connect;
  const origNetSocket = net.Socket;
  const origDnsLookup = dns.lookup;
  const origDnsResolve = dns.resolve;

  const forbiddenCall = (fnName) => () => {
    throw new Error(`SECURITY VIOLATION: Outbound network call detected via ${fnName}! Links must never be fetched.`);
  };

  try {
    // Replace all networking primitives with throwing stubs
    global.fetch = forbiddenCall("global.fetch");
    http.request = forbiddenCall("http.request");
    http.get = forbiddenCall("http.get");
    https.request = forbiddenCall("https.request");
    https.get = forbiddenCall("https.get");
    net.connect = forbiddenCall("net.connect");
    dns.lookup = forbiddenCall("dns.lookup");
    dns.resolve = forbiddenCall("dns.resolve");

    const cand = repo.createCandidate({
      name: "Offline Safety Candidate",
      email: "offline.safety@example.com",
    });

    const pdfPath = path.join(tempDir, "offline_test.pdf");
    fs.writeFileSync(pdfPath, fixtures.createPdfWithLinkAnnotation("https://www.linkedin.com/in/safe-officer"));

    const resume = repo.createResume({
      candidateId: cand.id,
      originalFilename: "offline_test.pdf",
      safeFilename: "offline_test.pdf",
      storagePath: pdfPath,
      mimeType: "application/pdf",
      fileSizeBytes: fs.statSync(pdfPath).size,
      sha256: "f".repeat(64),
      processingStatus: "Uploaded",
    });

    // Run complete extraction
    const res = await extractResumeText(resume.id, {
      repository: repo,
      leadsDir: tempDir,
    });

    assert.equal(res.status, "Extracted");
    assert.equal(res.linksFound, 1);

    const savedLinks = repo.listCandidateLinks(cand.id);
    assert.equal(savedLinks.length, 1);
    assert.equal(savedLinks[0].url, "https://www.linkedin.com/in/safe-officer");
  } finally {
    // Restore all networking primitives
    global.fetch = origFetch;
    http.request = origHttpRequest;
    http.get = origHttpGet;
    https.request = origHttpsRequest;
    https.get = origHttpsGet;
    net.connect = origNetConnect;
    net.Socket = origNetSocket;
    dns.lookup = origDnsLookup;
    dns.resolve = origDnsResolve;

    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
