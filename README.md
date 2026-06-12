# Canvas Grading Gadget

A local, instructor-facing web app for managing Canvas LMS courses. Connects to the Canvas API to pull real course data and provides a unified surface for monitoring student progress, evaluating assignments, generating AI-assisted feedback, and messaging students.

Built for Pass/No Pass courses with two structural types:
- **Type 188** — module-based completion (e.g. weekly reading + writing + discussion)
- **Type 488** — single end-of-term submission (e.g. internship report)

The course type system is configurable — adapt the grading logic in `backend/app/routes/grading.py` for your own course structures.

## Features

- **Dashboard** — at-a-glance progress across all courses and students
- **Roster view** — per-student completion status with pace indicators
- **SpeedGrader** — assignment-by-assignment grading with Canvas sync
- **AI Review** — Claude-assisted feedback on student submissions (PII anonymized before sending)
- **Messaging** — templated Canvas messages with personalized merge fields
- **Analytics** — completion heatmaps, word trees, grade distribution matrix
- **Reporting** — grade export aligned with Canvas bulk upload format

## Tech Stack

- **Frontend:** React 18 + Vite + Tailwind CSS
- **Backend:** Python FastAPI + SQLAlchemy + SQLite
- **External APIs:** Canvas LMS REST API, OpenAI-compatible API (for AI Review)

## Prerequisites

- Python 3.11+
- Node.js 18+
- Canvas LMS API token (from your Canvas profile settings)
- OpenAI API key (optional — only needed for AI Review features)

## Quick Start

1. **Configure environment:**
   ```bash
   cp backend/.env.example backend/.env
   # Edit backend/.env with your Canvas API token and base URL
   ```

2. **Run the app:**
   ```bash
   chmod +x init.sh
   ./init.sh
   ```

3. **Access the app:**
   - Frontend: http://localhost:5173
   - Backend API: http://localhost:8000
   - API Docs: http://localhost:8000/docs

## Configuration

Edit `backend/.env`:

```env
CANVAS_API_TOKEN=your_canvas_api_token_here
CANVAS_BASE_URL=https://your-institution.instructure.com/api/v1
OPENAI_API_KEY=your_openai_api_key_here   # optional
```

Your Canvas API token can be generated at: Canvas > Account > Settings > Approved Integrations > New Access Token.

## Project Structure

```
backend/
  app/
    main.py           # FastAPI application
    canvas_client.py  # Canvas API client (pagination, rate limiting)
    database.py       # SQLAlchemy setup
    models.py         # Database models
    routes/           # API route handlers
  requirements.txt
  .env.example
frontend/
  src/
    App.jsx           # React router setup
    components/       # Shared components
    pages/            # Page components
  package.json
  vite.config.js
init.sh               # Development setup script
```

## Adapting to Your Courses

The app detects course type by looking for "188" or "488" in the course name or code. To adapt for different course structures:

1. Update course type detection in `backend/app/routes/canvas.py`
2. Update grading logic in `backend/app/routes/grading.py`
3. Update messaging templates in `backend/app/routes/messaging.py`

## Screenshots

| Dashboard | SpeedGrader |
|-----------|-------------|
| ![Dashboard](doc-screenshots/v6-dashboard-light.png) | ![SpeedGrader](doc-screenshots/v6-speedgrader-light.png) |

| Roster | Analytics |
|--------|-----------|
| ![Roster](doc-screenshots/v6-roster-light.png) | ![Heatmap](doc-screenshots/v6-heatmap-light.png) |

## License

MIT — see [LICENSE](LICENSE)
