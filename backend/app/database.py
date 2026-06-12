import os
import time
import logging
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import sessionmaker, declarative_base

logger = logging.getLogger(__name__)

_STARTUP_MARKER = os.path.join(os.path.dirname(__file__), '..', '.last_startup')

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./grading.db")

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


@event.listens_for(engine, "connect")
def _set_wal_mode(dbapi_conn, _):
    """Enable WAL mode for better crash recovery and concurrent reads."""
    cursor = dbapi_conn.cursor()
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.close()


Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def migrate_schema(engine):
    """Add new columns to existing tables (idempotent)."""
    migrations = [
        "ALTER TABLE messages_sent ADD COLUMN canvas_user_id INTEGER",
        # Scrub any previously stored student names from message history
        "UPDATE messages_sent SET student_name = NULL WHERE student_name IS NOT NULL",
        "ALTER TABLE submissions ADD COLUMN attachments_json TEXT",
        "ALTER TABLE assignments ADD COLUMN discussion_topic_id INTEGER",
    ]
    with engine.connect() as conn:
        for sql in migrations:
            try:
                conn.execute(text(sql))
                conn.commit()
                logger.info("Migration applied: %s", sql)
            except Exception:
                # Column already exists
                conn.rollback()


def clear_ephemeral_data(engine):
    """Delete student PII from ephemeral tables on cold start only.

    Skips clearing if the server restarted within 10 minutes (hot-reload).
    Assignments and assignment_groups are course structure (not PII) and are never cleared.
    Persistent tables (courses, terms, message_templates, grade_sync_log,
    grade_reports, student_settings) are kept.
    Messages_sent is cleared: message metadata (canvas_user_id, timestamps) is an
    education record; Canvas conversations are the system of record.
    """
    # Skip clearing on hot-reload (rapid restarts)
    try:
        if os.path.exists(_STARTUP_MARKER):
            last = os.path.getmtime(_STARTUP_MARKER)
            if time.time() - last < 600:
                logger.info("Recent session detected (< 10 min) — skipping ephemeral data clear")
                # Touch marker for next reload
                os.utime(_STARTUP_MARKER, None)
                return
    except Exception:
        pass

    # Write marker for future hot-reload detection
    try:
        with open(_STARTUP_MARKER, 'w') as f:
            f.write(str(time.time()))
    except Exception:
        pass

    ephemeral_deletes = [
        "DELETE FROM submissions",
        # assignments and assignment_groups are course structure, not PII — keep them
        "DELETE FROM enrollments",
        "DELETE FROM students",
        # Message metadata (canvas_user_id, timestamps) is an education record.
        # Canvas conversations are the system of record; no local copy needed.
        "DELETE FROM messages_sent",
    ]
    with engine.connect() as conn:
        for sql in ephemeral_deletes:
            try:
                result = conn.execute(text(sql))
                if result.rowcount > 0:
                    logger.info("Cleared %d rows: %s", result.rowcount, sql)
            except Exception as e:
                logger.warning("Could not execute %s: %s", sql, e)
        conn.commit()
    logger.info("Ephemeral student data cleared (cold start)")


def log_data_inventory(engine):
    """Log a startup summary of persistent Restricted data on this device.

    Produces a baseline record in server output that can be used for breach
    notification characterization if the device is later lost or stolen.
    See GET /api/data/inventory for the full structured version.
    """
    try:
        with engine.connect() as conn:
            sg = conn.execute(text(
                "SELECT COUNT(*) FROM speedgrader_grades"
            )).scalar() or 0
            sg_c = conn.execute(text(
                "SELECT COUNT(*) FROM speedgrader_grades "
                "WHERE comment IS NOT NULL AND comment != ''"
            )).scalar() or 0
            gsl = conn.execute(text("SELECT COUNT(*) FROM grade_sync_log")).scalar() or 0
            ss = conn.execute(text("SELECT COUNT(*) FROM student_settings")).scalar() or 0
        logger.info(
            "Persistent data on this device — "
            "speedgrader_grades: %d (%d with comments) | "
            "grade_sync_log: %d | student_settings: %d | "
            "Full detail: GET /api/data/inventory",
            sg, sg_c, gsl, ss,
        )
    except Exception as e:
        logger.warning("Could not log data inventory at startup: %s", e)
