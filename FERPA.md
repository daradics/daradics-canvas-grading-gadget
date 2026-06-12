# FERPA Compliance Notes

Canvas Grading Gadget handles student educational records. This document explains exactly
what data is stored, for how long, why, and what you are responsible for as a deployer.

## Who Is Responsible

**You are.** This tool helps instructors interact with Canvas — it does not make compliance
decisions on your behalf. Canvas is the system of record for all student data. This app is
a view layer over Canvas, not a separate data store.

Your institution's FERPA obligations apply to how you use this tool, including where you
run it, who can access the machine, and how long you keep any exports.

---

## What Data Is Stored and For How Long

### Ephemeral (cleared on cold start)

These tables are deleted every time the server restarts after more than 10 minutes of
inactivity. They are not considered durable storage.

| Table | Contents | Why stored |
|-------|----------|------------|
| `students` | name, email, canvas_user_id | Needed for UI display during active session |
| `enrollments` | credit_hours, student_group, grade | Needed for completion matrix and grading |
| `submissions` | score, grade, workflow_state, submission body | Needed for SpeedGrader |
| `messages_sent` | canvas_user_id, course_id, status, timestamp | Cleared on restart; Canvas conversations are the record |

### Persistent (survives restarts)

These tables are not cleared automatically. They contain course structure and
instructor preferences that are expensive to re-enter.

| Table | Contents | FERPA consideration |
|-------|----------|---------------------|
| `courses` / `terms` | Course name, code, dates | Not PII; course metadata only |
| `assignments` / `assignment_groups` | Assignment names, points, structure | Not PII |
| `message_templates` | Template text (no student data) | Not PII |
| `student_settings` | `canvas_user_id`, credit_hours, student_group | Low-sensitivity PII; used for term-to-term migration |
| `grade_sync_log` | `canvas_user_id`, grade values, sync timestamps | Education record; treat as FERPA data |
| `grade_reports` | Sync event timestamps (no grade values) | Minimal; safe |
| `speedgrader_grades` | `canvas_user_id`, grade, comment | Education record; required for SpeedGrader to work across brief restarts |

### What Is Never Stored

- Student names or email addresses in any persistent table
- Full message bodies (Canvas conversations are the record)
- Raw submission file contents (files are streamed from Canvas on demand)

---

## Logs

Application logs are written to **stderr only** — not to a file — by default. Logs use
Canvas user IDs, not student names. If you redirect server output to a file:

- That file contains education record metadata (user IDs + grade outcomes)
- Treat it as a FERPA record
- Delete it at the end of each term

---

## Grade Export Files

The registrar-format CSV export (Reports page) contains student names and grades. It is
streamed directly to your browser — the app does not save a copy. You are responsible for
handling that file according to your institution's data policies.

---

## Single-User Constraint

**This app does not support multi-user access.** It has no authentication layer.

- Run it only on your own machine
- Do not deploy it on a shared server, lab machine, or network-accessible host
- Do not leave the server running unattended on a machine others can access

The app enforces this on macOS and Linux with a process lock that prevents two instances
from running simultaneously. This does not prevent a second person from using the same
already-running instance.

---

## Data Inventory and Breach Notification

If your device is lost or stolen, you need to be able to identify which students'
records were on it. Use the inventory endpoint before reporting:

```
GET http://localhost:8000/api/data/inventory
```

This returns a structured list of every course and term represented in the persistent
tables, the count of grade records and comments, and the oldest record date. Share this
output with your institution's IT Security or Privacy Officer when reporting.

At UO: security@uoregon.edu — Restricted data incidents require notification within 24 hours.

## Retention Management

To purge grade records for courses older than 13 months (current + one prior term):

```
DELETE http://localhost:8000/api/data/grades/prior-terms
```

To clear only comment text on old records (retains grade history):

```
DELETE http://localhost:8000/api/data/grades/comments
```

Run the first command at the start of each academic year. Run the second if a student
requests inspection of prior-term feedback and you want to confirm what exists.

## End-of-Term Checklist

Before the next term begins (or before decommissioning the app):

- [ ] Run `GET /api/data/inventory` — note what persistent records exist
- [ ] Run `DELETE /api/data/grades/prior-terms` — purge records older than 13 months
- [ ] Stop the server — triggers a cold start that clears all ephemeral tables
- [ ] Delete any grade export CSV files from your downloads folder
- [ ] Delete any log files if you were capturing server output to a file
- [ ] Verify your Canvas API token is still valid; rotate it
- [ ] Consider deleting `grading.db` entirely if you no longer need local grade history
      (`student_settings` and `grade_sync_log` will be rebuilt on next sync)

---

## Questions for Your Institution

If your institution's FERPA officer asks about this tool, the key points are:

1. Student data is fetched from Canvas at runtime and cleared on restart — Canvas is the primary store
2. The app writes grades back to Canvas; it does not maintain a parallel grade book
3. All messaging goes through Canvas conversations — the app logs only metadata
4. The database file is on the instructor's local machine, not a server or cloud service
5. No student data is sent to third-party services

For deeper institutional review, share this file and `SECURITY.md`.
