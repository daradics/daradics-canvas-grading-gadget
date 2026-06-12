import os
import sys
import atexit
import logging
from dotenv import load_dotenv
load_dotenv()

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.database import engine, Base, migrate_schema, clear_ephemeral_data, log_data_inventory
from app.routes import health, canvas, courses, students, assignments, grading, messaging, documents, terms, reporting, analytics, speedgrader, data

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# Single-user process lock — prevents accidental concurrent access to the same database.
# This is a macOS/Linux safety net; it is skipped silently on Windows.
try:
    import fcntl as _fcntl
    _lock_path = os.path.join(os.path.dirname(__file__), '..', '.server.lock')
    _lock_fh = open(_lock_path, 'w')
    try:
        _fcntl.flock(_lock_fh.fileno(), _fcntl.LOCK_EX | _fcntl.LOCK_NB)
        _lock_fh.write(str(os.getpid()))
        _lock_fh.flush()
        atexit.register(_lock_fh.close)
    except IOError:
        print(
            "\nERROR: Another Canvas Grading Gadget instance is already running.\n"
            "Close it first, or delete backend/.server.lock if it is stale.\n",
            file=sys.stderr,
        )
        sys.exit(1)
except ImportError:
    pass  # fcntl unavailable on Windows — single-user lock skipped

app = FastAPI(title="Canvas Grading Gadget", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Create database tables
Base.metadata.create_all(bind=engine)
logger.info("SQLite database connected and tables created successfully")

# Run schema migrations (add new columns idempotently)
migrate_schema(engine)

# Clear all ephemeral student data from previous sessions
clear_ephemeral_data(engine)
logger.info("Startup complete — no student PII persisted from prior sessions")

# Log persistent data inventory — baseline record for breach notification awareness
log_data_inventory(engine)

# Include routers
app.include_router(health.router, prefix="/api", tags=["health"])
app.include_router(canvas.router, prefix="/api/canvas", tags=["canvas"])
app.include_router(courses.router, prefix="/api", tags=["courses"])
app.include_router(students.router, prefix="/api", tags=["students"])
app.include_router(assignments.router, prefix="/api", tags=["assignments"])
app.include_router(grading.router, prefix="/api", tags=["grading"])
app.include_router(messaging.router, prefix="/api", tags=["messaging"])
app.include_router(documents.router, prefix="/api", tags=["documents"])
app.include_router(terms.router, prefix="/api", tags=["terms"])
app.include_router(reporting.router, prefix="/api", tags=["reporting"])
app.include_router(analytics.router, prefix="/api", tags=["analytics"])
app.include_router(speedgrader.router, prefix="/api", tags=["speedgrader"])
app.include_router(data.router, prefix="/api", tags=["data"])
