# Genie audio tests

Checks, for every role and screen size, which lines of the careers genie are spoken in full and which are not,
then writes a report and one ticket per distinct problem.

## Run it (Windows PowerShell, project folder)
1. `npm start` in one window and leave it running (needs `GENIE_QUESTIONS_ENABLED=true` in `.env`).
2. In a second window: `node tests/genie-audio/run.js --quick` (one role) or `node tests/genie-audio/run.js` (all roles).
   Add `--headed` to watch the browser.
3. Results are in `test-results/genie-audio/<time>/`: `report.md`, `tickets/TICKET-###.md`, `tickets.csv`, `results.json`.

## What it checks
- Static: every line in `site/genie-audio/lines.json` has an mp3 of a sane size; every role question the server can ask has an audio line.
- Browser: desktop, phone with scrolling away, vague answers (follow-ups), voice off.
- Problem types: MISSING_FILE, TINY_FILE, QUESTION_HAS_NO_AUDIO, TEXT_ONLY, NO_AUDIO, NOT_FINISHED, CUT_OFF,
  AUDIO_LOAD_ERROR, AUDIO_PLAYED_WHILE_VOICE_OFF, PAGE_ERROR, SCENARIO_ERROR.

## Prompt for Claude desktop
> Run `node tests/genie-audio/run.js` in this project. Read `test-results/genie-audio/<latest>/report.md` and every ticket.
> For each ticket, open the files named in "Suggested fix", find the root cause, and add it to the ticket under "Root cause"
> and "Proposed change". Do not change any code or audio files until I approve. Finish with a table: case, audio plays yes/no, ticket id.

## Genie flows
The server's `GENIE_FLOW` decides what `run.js` tests. `legacy`: the interview matrix above. `profile` (default): the new
chat on the running server (never submitted), then `profile.js`, which starts a private copy with mock speech providers
(role step, prefill, apply again, General profile, each voice mode, mic denied, name skipped). Live-only lines shown as
text are expected, not failures. Any use of a browser or system voice fails the run.
Speech to text on your own recordings: `node tests/genie-stt/check.js <folder>`.
