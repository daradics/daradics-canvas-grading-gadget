import logging
from dotenv import load_dotenv
load_dotenv()

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.database import engine, Base, migrate_schema, clear_ephemeral_data
from app.routes import health, canvas, courses, students, assignments, grading, messaging, ai_grading, documents, terms, reporting, analytics, speedgrader

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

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

# Include routers
app.include_router(health.router, prefix="/api", tags=["health"])
app.include_router(canvas.router, prefix="/api/canvas", tags=["canvas"])
app.include_router(courses.router, prefix="/api", tags=["courses"])
app.include_router(students.router, prefix="/api", tags=["students"])
app.include_router(assignments.router, prefix="/api", tags=["assignments"])
app.include_router(grading.router, prefix="/api", tags=["grading"])
app.include_router(messaging.router, prefix="/api", tags=["messaging"])
app.include_router(ai_grading.router, prefix="/api/ai", tags=["ai"])
app.include_router(documents.router, prefix="/api", tags=["documents"])
app.include_router(terms.router, prefix="/api", tags=["terms"])
app.include_router(reporting.router, prefix="/api", tags=["reporting"])
app.include_router(analytics.router, prefix="/api", tags=["analytics"])
app.include_router(speedgrader.router, prefix="/api", tags=["speedgrader"])
