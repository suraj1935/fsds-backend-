# FSDS Talent Intelligence & Candidate Matching Architecture (v1.0 Foundation)

## 1. Overview
The FSDS Talent Intelligence platform provides a modular, privacy-preserving candidate matching foundation. It separates resume parsing and job requirement analysis into independent pipelines that each emit versioned, standard JSON profiles (`CandidateProfile_v1.0` and `JobRequirementProfile_v1.0`). The matching engine operates exclusively on these normalized profiles, never touching raw documents directly.

---

## 2. Entity Relationship Model

```mermaid
erDiagram
    CANDIDATE ||--o{ RESUME : "has many"
    CANDIDATE ||--o{ CANDIDATE_SKILL : "possesses"
    CANDIDATE ||--o{ RECRUITMENT_STAGE : "progresses through"
    CANDIDATE ||--o{ RECRUITER_REVIEW : "evaluated by"
    CANDIDATE ||--o{ MATCH_RESULT : "matched in"
    JOB ||--o{ MATCH_RESULT : "targeted by"
    JOB ||--o{ RECRUITMENT_STAGE : "associates"
    JOB ||--o{ RECRUITER_REVIEW : "scoped to"
    CANDIDATE ||--o{ AUDIT_LOG : "tracked by"
    RESUME ||--o{ AUDIT_LOG : "tracked by"

    CANDIDATE {
        string id PK
        string name
        string email
        string normalizedEmail
        string phone
        string normalizedPhone
        string currentTitle
        number experienceYears
        string location
        string status
        datetime createdAt
        datetime updatedAt
    }

    RESUME {
        string id PK
        string candidateId FK
        string originalFilename
        string safeFilename
        string storagePath
        string mimeType
        number fileSizeBytes
        string sha256
        string extractedText
        json extractionHistory
        string processingStatus
        datetime createdAt
        datetime updatedAt
    }

    JOB {
        string id PK
        string title
        string summary
        string experience
        string experienceText
        number minimumExperience
        number maximumExperience
        json locations
        string type
        string workMode
        json skills
        json mandatorySkills
        json preferredSkills
        json educationRequirements
        json certifications
        json roleResponsibilities
        string jobPriority
        string status
        json keywords
        datetime createdAt
        datetime updatedAt
    }

    CANDIDATE_SKILL {
        string id PK
        string candidateId FK
        string resumeId FK
        string skill
        string levelOfEvidence
        string sourceLocation
        datetime createdAt
        datetime updatedAt
    }

    MATCH_RESULT {
        string id PK
        string candidateId FK
        string jobId FK
        number overallScore
        json scoreBreakdown
        json matchedSkills
        json missingMandatorySkills
        json evidence
        json concerns
        string matcherVersion
        datetime createdAt
    }

    RECRUITMENT_STAGE {
        string id PK
        string candidateId FK
        string jobId FK
        string stage
        string notes
        string createdBy
        datetime timestamp
        datetime createdAt
    }

    RECRUITER_REVIEW {
        string id PK
        string candidateId FK
        string jobId FK
        string decision
        string reason
        string notes
        string reviewerId
        datetime timestamp
        datetime createdAt
    }

    AUDIT_LOG {
        string id PK
        string entityType
        string entityId
        string action
        json changes
        string actor
        datetime timestamp
    }
```

### Key Cardinalities (One-to-Many Links)
- **1 Candidate -> Many Resumes**: A candidate may submit updated resumes over time or apply to multiple positions.
- **1 Candidate -> Many CandidateSkills**: Skills extracted across resumes with granular evidence levels (`mentioned`, `shown_in_project`, `verified_by_recruiter`).
- **1 Candidate -> Many MatchResults**: Evaluated against multiple open job requisitions across different matcher versions.
- **1 Candidate -> Many RecruitmentStages**: Complete stage lifecycle tracking (`screening` -> `shortlisted` -> `interview` -> `offer` -> `joined` / `rejected`).
- **1 Candidate -> Many RecruiterReviews**: Human decisions recorded per job application with mandatory reasons for reject and hold (serving as benchmark training labels for future model fine-tuning) and optional reasons for shortlist and hire.
- **1 Entity -> Many AuditLog entries**: Append-only change history recording every mutation.

---

## 3. End-to-End Data Flow

```mermaid
flowchart TD
    subgraph Intake["1. Resume Intake & Verification"]
        A[Candidate Application / Careers Form] --> B[File Validation: Signature, Extension, Size]
        B --> C[Deduplication Check: Normalized Email & Phone]
        C -->|Match Found| D[Link to Existing Candidate ID]
        C -->|New Applicant| E[Create New Candidate ID]
        C -->|Hash Match Only| F[Flag 'Review Required, Duplicate File' - Do Not Auto-Merge]
        D --> G[Store Secure File on Disk & Create Resume Entity: Status = Uploaded]
        E --> G
        F --> G
    end

    subgraph Extraction["2. Text Extraction & Profile Generation"]
        G --> H{File Type Router}
        H -->|PDF| I[Extract PDF Text Layer]
        H -->|DOCX| J[Parse DOCX XML Streams]
        H -->|DOC| K[Parse Binary / RTF Stream]
        I --> L{Text Layer Present?}
        L -->|No / Scanned| M[Set Status: 'Review Required, needs OCR' - Do Not Guess]
        L -->|Yes| N[Set Status: Extracted]
        J --> N
        K --> N
        N --> O[Resume Profile Extractor]
        O --> P[Emit CandidateProfile_v1.0 JSON]
    end

    subgraph JobAnalysis["3. Job Requirement Analysis"]
        Q[Job Openings: openings.json + Extended Metadata] --> R[Job Profile Extractor]
        R --> S[Emit JobRequirementProfile_v1.0 JSON]
    end

    subgraph Matching["4. Matching Engine (Decoupled)"]
        P --> T[Matching Engine Interface: IMatcherEngine]
        S --> T
        T --> U[Baseline Matcher: TF-IDF + Cosine Similarity + Rule Verification]
        U --> V[Emit MatchResult Entity: Score Breakdown, Matched Skills, Gaps, Evidence]
    end

    subgraph Dashboard["5. Recruiter Review & Decision Capture"]
        V --> W[Admin API: /api/admin/talent/]
        W --> X[Human Recruiter Decision: Shortlist / Reject / Hold / Hire]
        X --> Y[Capture RecruiterReview: Mandatory Reason for Reject/Hold - Training Labels]
        Y --> Z[Append AuditLog & Update RecruitmentStage]
    end
```

---

## 4. Architectural Boundaries & Decoupling Principles

1. **Independent Extractors, Standard Schemas**:
   - The **Resume Extraction** subsystem (`server/talent/extraction/`) is completely decoupled from job requirements. It extracts plain text, identifies skills, and emits `CandidateProfile_v1.0`.
   - The **Job Analysis** subsystem (`server/talent/jobs/`) parses job openings and emits `JobRequirementProfile_v1.0`.
   - Neither module knows about the other.
2. **Schema-Only Matching**:
   - The **Matching Engine** (`server/talent/matching/`) never reads raw resume documents or raw job files. It consumes *only* `CandidateProfile_v1.0` and `JobRequirementProfile_v1.0` JSON objects.
   - Any future ML/LLM matcher can replace or benchmark against the baseline engine by implementing the identical interface.
3. **Strict Human-in-the-Loop**:
   - Algorithms produce scores, matched evidence, and identified concerns.
   - No applicant is ever rejected automatically.
   - Recruiter review records require an explicit reason string for reject and hold decisions, establishing the gold-standard supervised dataset for subsequent iterations.
