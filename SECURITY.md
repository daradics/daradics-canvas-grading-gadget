# Security Policy

## Scope

This is a single-user local application. It is not designed for multi-user deployment or
exposure to the public internet. The threat model is a single instructor running the app
on their own machine.

## Sensitive Data Handled

- **Canvas API token** — stored in `backend/.env`, never committed to git
- **Student submission content** — fetched from Canvas at runtime, stored temporarily in
  SQLite, and cleared on every server restart (`clear_ephemeral_data()` in `main.py`)
- **Uploaded files** — stored in `backend/uploads/`, excluded from git via `.gitignore`
- **AI submissions** — student text is anonymized before being sent to any external AI API
  (see `anonymize_text()` in `backend/app/routes/ai_grading.py`)

## What Is Never Committed

The `.gitignore` is configured to block:
- `backend/.env` — API tokens
- `*.db` — SQLite databases containing student data
- `backend/uploads/` — uploaded student files

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities. Instead, use
GitHub's private vulnerability reporting:

1. Go to the repository's **Security** tab
2. Click **Report a vulnerability**
3. Describe the issue and, if possible, steps to reproduce it

For lower-severity concerns, a regular issue is fine.

## Recommended Hardening

If you adapt this app for any shared or networked context:

- Add authentication before exposing the API to any network
- Set `allow_origins` in `main.py` to your specific frontend origin rather than localhost
- Consider encrypting the SQLite database at rest if your machine is shared
- Rotate your Canvas API token regularly and use the minimum required permissions
