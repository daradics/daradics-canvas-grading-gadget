# Contributing

Contributions are welcome. This is a small, focused tool — please keep that spirit in mind.

## Getting Started

1. Fork the repo and clone your fork
2. Follow the setup steps in the README
3. Create a branch: `git checkout -b your-feature-name`
4. Make your changes
5. Open a pull request against `main`

## What to Contribute

**Good fits:**
- Bug fixes
- Support for additional Canvas course structures beyond 188/488 types
- Improved error handling and edge cases
- Documentation improvements
- UI/UX improvements to existing pages

**Please discuss first (open an issue):**
- New pages or major features
- Changes to the database schema
- Changes to how student data is handled or stored

## Code Style

**Backend (Python):**
- Follow PEP 8
- Use type hints where practical
- Keep route handlers thin — business logic belongs in utility functions

**Frontend (React/JSX):**
- Functional components with hooks
- Tailwind for styling — avoid inline styles
- Keep components focused; split if a file exceeds ~300 lines

## Student Data Guidelines

This app handles real student data when connected to Canvas. Any contribution must:
- Never log student names, IDs, or submission content to the console in production
- Anonymize before sending to any external API (follow the pattern in `ai_grading.py`)
- Not add any new persistence of student PII beyond what already exists

## Running the App

```bash
# Backend
cd backend
source venv/bin/activate
uvicorn app.main:app --reload

# Frontend (separate terminal)
cd frontend
npm run dev
```

## Reporting Bugs

Use the GitHub issue tracker. Include:
- What you expected to happen
- What actually happened
- Your Canvas instance type (Instructure-hosted, self-hosted, etc.)
- Relevant error messages from the browser console or backend logs

Do not include student data, API tokens, or course IDs in bug reports.
