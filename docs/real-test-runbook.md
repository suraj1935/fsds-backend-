# Real-Resume Owner Test Runbook (PowerShell)

Use this runbook to test the candidate screening pipeline on local real resumes (or a local trial copy) without touching production data (`data\talent\talent.sqlite`), `data\job-requirements.json`, or `.env`.

All commands assume your PowerShell working directory is the project root (`fsds-website`). Replace `trial` with your chosen `<run-name>` when running on real resumes, and `local-samples\real-resumes-trial` with `local-samples\real-resumes`.

---

## Step 1: Prepare folders and job requirements copy

Create the run folder and copy your confirmed job requirements file into it (never edit `data\job-requirements.json` for a test run).

```powershell
New-Item -ItemType Directory -Force -Path "local-samples\real-resumes-trial", "data\real\trial" | Out-Null
Copy-Item -Path "data\rehearsal\synthetic35\job-requirements.json" -Destination "data\real\trial\job-requirements.json" -Force
```

- **Success output:** Folders created silently; `data\real\trial\job-requirements.json` is ready.
- **Common error:** `Cannot find path ...` if you are not in the project root. Run `Get-Location` to check your directory.

---

## Step 2: Pre-check and dry-run import

Scan the resume folder first. This checks how many files are readable and how many contain real-looking email addresses or phone numbers, without printing any contact details or writing to the database.

```powershell
node scripts/talent-real-import.js --dir local-samples\real-resumes-trial --db data\real\trial\talent-real.db --managed-dir data\real\trial\managed
```

- **Success output:**
  ```text
  Pre-check on "...\local-samples\real-resumes-trial":
    Files found: 35
    Readable files: 35
    Files with real-looking email or phone: 0
  Dry run complete (no files imported). Pass --yes to confirm import into data/real/talent-real.db.
  ```
  If real-looking contact details are found, a `WARNING:` line is printed reminding you to keep `data/real/` local.
- **Common errors:**
  - `Refused: real resume import database "..." must be inside data/real/.` — Make sure `--db` points inside `data\real\`.
  - `Source folder not found` — Check the `--dir` path.

---

## Step 3: Confirm and import resumes

Once you have reviewed the pre-check counts, run the same command with `--yes` to create `data\real\trial\talent-real.db` and import the resumes.

```powershell
node scripts/talent-real-import.js --dir local-samples\real-resumes-trial --db data\real\trial\talent-real.db --managed-dir data\real\trial\managed --yes
```

- **Success output:** Lists each file as `[Sample <id>] ... (imported)` and ends with:
  ```text
  Summary (Committed):
    Imported: 35
    Skipped:  0
    Failed:   0
  ```
- **Output files:** `data\real\trial\talent-real.db` and managed copies in `data\real\trial\managed\`.
- **Common error:** `skipped: already imported (duplicate sha256)` — Safe; the resume is already in the database.

---

## Step 4: Import confirmed job requirements

Load the confirmed jobs from your run's copy into the trial database.

```powershell
node scripts/talent-jobs-import.js --file data\real\trial\job-requirements.json --db data\real\trial\talent-real.db
```

- **Success output:**
  ```text
  --- Importing Job Requirements (LIVE) ---
  [CREATED] Job r02843780: "Sailpoint Developer" imported as active (open)
  [CREATED] Job sfmc-developer: "Salesforce Marketing Cloud Developer" imported as active (open)
  ```
- **Common errors:**
  - `Talent database does not exist at: ...` — Run Step 3 first, or add `--create-db`.
  - `Skipped unconfirmed` — Ensure `"confirmed": true` is set in `data\real\trial\job-requirements.json`.

---

## Step 5: Match candidates against each job

Run the matcher and save results for each job ID.

```powershell
node scripts/talent-match.js --job sfmc-developer --db data\real\trial\talent-real.db --save
node scripts/talent-match.js --job r02843780 --db data\real\trial\talent-real.db --save
```

- **Success output:** Prints the ranked table and ends with `Saved Match Results: Total Scored: 35 | Created: 35`.
- **Common error:** `Error: --job <id> is required.` — Pass `--job <id>` for each job you want to score.

---

## Step 6: Build the offline report page

Generate the self-contained HTML report for the run.

```powershell
node scripts/talent-demo.js --real-local --run-name trial --db data\real\trial\talent-real.db
```

- **Success output:** `Wrote demo report to ...\data\real\trial\demo.html`
- **Output file:** `data\real\trial\demo.html`
- **How to open it:** Double-click `data\real\trial\demo.html` in File Explorer, or run:
  ```powershell
  Invoke-Item data\real\trial\demo.html
  ```
- **Common errors:**
  - `Refused: with --real-local, database path "..." must be inside data/real/.` — Check `--db`.
  - `Refused: production database "..." is never allowed.` — Never pass `data\talent\talent.sqlite`.

---

## Step 7: Create the recruiter rating sheet

Generate a blank rating sheet and plain-language instructions.

```powershell
node scripts/talent-real-rating-sheet.js --run-name trial --db data\real\trial\talent-real.db
```

- **Success output:** `Wrote 70 rows to ...\data\real\trial\rating-sheet.csv and instructions to ...\data\real\trial\rating-instructions.txt`
- **Output files:** `data\real\trial\rating-sheet.csv`, `data\real\trial\rating-instructions.txt`
- **How to hand it to the recruiter:** Send `rating-sheet.csv` and `rating-instructions.txt` together (they contain pseudonyms and job titles only, no names, emails, or phone numbers). Ask the recruiter to fill in `fit` (`0`, `1`, `2`, or `3`) and optional plain notes without adding personal details.

---

## Step 8: Create the dev/test split and owner summary

Once ratings are filled in (`labels-filled.csv`), create the split and generate `summary.md` using the DEV set only.

```powershell
node scripts/talent-split.js --labels data\real\trial\labels-filled.csv --out data\real\trial\split.json --db data\real\trial\talent-real.db
node scripts/talent-owner-summary.js --run-name trial --db data\real\trial\talent-real.db --labels data\real\trial\labels-filled.csv --split data\real\trial\split.json
```

- **Success output:**
  ```text
  Split written to: data\real\trial\split.json (Total: 35, Dev: 24, Test: 11, Folds: 5, Seed: 42)
  Wrote owner summary to ...\data\real\trial\summary.md
  ```
- **Output files:** `data\real\trial\split.json`, `data\real\trial\summary.md`
- **How to read `summary.md`:** Open `data\real\trial\summary.md` in any text or Markdown viewer. Check the **Acceptance checks** section at the bottom for `[PASS]` or `[FAIL]` against `data\real\acceptance.json`. Remember that small resume counts give rough numbers.
- **Common errors:**
  - `Label CSV is empty or missing header row.` — Ensure the labels CSV has `candidate_id,job_id,job_title,fit,rater,notes` and non-empty `fit` values.
  - `Error: scoring the blind test set requires --confirm-test.` — Only use `--set test --confirm-test` at the very end for a final blind check (every test run is logged to `data\labels\test-runs.log`).

---

## What the owner receives

- **`data\real\<run-name>\demo.html`**: Interactive offline report showing ranked pseudonyms, match scores, skill/experience details, and "Worth a second look" flags. Safe to review internally.
- **`data\real\<run-name>\summary.md`**: Plain-language summary of how well the ranking matched recruiter ratings on the DEV set, which warnings appeared, and whether each acceptance check passed or failed.
- **`data\real\<run-name>\rating-sheet.csv` & `rating-instructions.txt`**: Blank rating sheet (pseudonyms + job titles only) and 0–3 scale guide for the recruiter.

**What must NOT be shared outside the team:**
- Anything in `local-samples\real-resumes\` (raw resume files with real names and contact details).
- `data\real\<run-name>\talent-real.db` and `data\real\<run-name>\managed\` (database and stored resume copies).
- `data\real\<run-name>\demo.html` and `summary.md` (marked for internal testing only; do not share outside the team).
