"""
Restricted data inventory and retention management.

GET    /api/data/inventory            — Structured inventory of all student records on
                                        this device. Required for FERPA breach notification.
DELETE /api/data/grades/prior-terms   — Purge speedgrader_grades for courses whose term
                                        ended more than 13 months ago.
DELETE /api/data/grades/comments      — Clear comment text on grades older than 13 months
                                        while retaining the grade record itself.
"""
import logging
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    Course, Enrollment, GradeSyncLog, MessageSent,
    SpeedGraderGrade, Student, StudentSettings, Submission,
)

router = APIRouter()
logger = logging.getLogger(__name__)

# Current term + one prior term grace period (~13 months).
# Records older than this are eligible for purge.
_RETENTION_DAYS = 395


@router.get("/data/inventory")
def get_data_inventory(db: Session = Depends(get_db)):
    """Return a structured inventory of all Restricted student data on this device.

    Use this endpoint before reporting a device loss or theft under FERPA breach
    notification requirements. The output identifies which students' records were
    on the device and in which courses — the minimum information required to
    notify affected individuals and your institution's privacy office.
    """
    # Ephemeral tables (cleared on cold start)
    student_count = db.query(func.count(Student.id)).scalar() or 0
    enrollment_count = db.query(func.count(Enrollment.id)).scalar() or 0
    submission_count = db.query(func.count(Submission.id)).scalar() or 0
    message_count = db.query(func.count(MessageSent.id)).scalar() or 0

    # SpeedGrader grades — persistent, may contain sensitive comment text
    sg_total = db.query(func.count(SpeedGraderGrade.id)).scalar() or 0
    sg_with_comments = (
        db.query(func.count(SpeedGraderGrade.id))
        .filter(SpeedGraderGrade.comment.isnot(None), SpeedGraderGrade.comment != "")
        .scalar() or 0
    )
    sg_oldest = db.query(func.min(SpeedGraderGrade.created_at)).scalar()

    # Resolve course names for each set of speedgrader records
    sg_courses = []
    for (cid,) in db.query(SpeedGraderGrade.canvas_course_id).distinct().all():
        course = db.query(Course).filter(Course.canvas_course_id == cid).first()
        if course:
            term_name = course.term.name if course.term else "unknown term"
            sg_courses.append({"canvas_course_id": cid, "name": course.name, "term": term_name})
        else:
            sg_courses.append({
                "canvas_course_id": cid,
                "name": None,
                "term": "course no longer in local DB — purge by age with DELETE /api/data/grades/prior-terms",
            })

    # Grade sync log — persistent
    gsl_count = db.query(func.count(GradeSyncLog.id)).scalar() or 0
    gsl_oldest = db.query(func.min(GradeSyncLog.synced_at)).scalar()

    # Student settings — persistent (canvas_user_id + credit_hours, no names)
    ss_count = db.query(func.count(StudentSettings.id)).scalar() or 0

    logger.info(
        "Data inventory requested — students(live): %d, sg_grades: %d (%d with comments)",
        student_count, sg_total, sg_with_comments,
    )

    return {
        "generated_at": datetime.utcnow().isoformat() + "Z",
        "breach_notification": {
            "note": (
                "If this device is lost or stolen, use this inventory to characterize "
                "the exposure. Report to your institution's IT Security office immediately. "
                "At UO: security@uoregon.edu — Restricted data incidents require notification "
                "within 24 hours."
            ),
            "cleanup_endpoint": "DELETE /api/data/grades/prior-terms",
        },
        "ephemeral": {
            "note": "Cleared automatically on cold start (server idle > 10 minutes). "
                    "If server is currently running, these records are live in memory.",
            "students": student_count,
            "enrollments": enrollment_count,
            "submissions": submission_count,
            "messages_sent": message_count,
        },
        "persistent": {
            "note": "Retained across restarts until explicitly deleted.",
            "speedgrader_grades": {
                "total_records": sg_total,
                "records_with_comments": sg_with_comments,
                "oldest_record": sg_oldest.isoformat() if sg_oldest else None,
                "courses": sg_courses,
                "warning": (
                    "Comments may contain sensitive instructor feedback including "
                    "accommodation notes and academic integrity observations. "
                    "These are education records subject to student inspection rights."
                ) if sg_with_comments > 0 else None,
            },
            "grade_sync_log": {
                "total_entries": gsl_count,
                "oldest_entry": gsl_oldest.isoformat() if gsl_oldest else None,
                "note": "canvas_user_id + grade values — no student names",
            },
            "student_settings": {
                "total_records": ss_count,
                "note": "canvas_user_id + credit_hours per course — no names stored",
            },
        },
    }


@router.delete("/data/grades/prior-terms")
def purge_prior_term_grades(db: Session = Depends(get_db)):
    """Delete speedgrader_grades for courses whose term ended more than 13 months ago.

    Retains records for the current term and the immediately prior term.
    Run this at the start of each academic year as part of the FERPA end-of-year
    cleanup described in FERPA.md.

    Two-pass strategy:
    1. Delete by term: records for courses whose Canvas term end_date is past the cutoff.
    2. Delete by age: any remaining records older than the cutoff by created_at,
       covering courses that have been removed from the local courses table.
    """
    cutoff = date.today() - timedelta(days=_RETENTION_DAYS)
    cutoff_dt = datetime.combine(cutoff, datetime.min.time())

    # Pass 1: delete by term end date
    stale_canvas_course_ids = []
    for course in db.query(Course).all():
        if course.term and course.term.end_date and course.term.end_date < cutoff:
            stale_canvas_course_ids.append(course.canvas_course_id)

    deleted_by_term = 0
    if stale_canvas_course_ids:
        deleted_by_term = (
            db.query(SpeedGraderGrade)
            .filter(SpeedGraderGrade.canvas_course_id.in_(stale_canvas_course_ids))
            .delete(synchronize_session=False)
        )

    # Pass 2: delete any records older than cutoff by creation date
    deleted_by_age = (
        db.query(SpeedGraderGrade)
        .filter(SpeedGraderGrade.created_at < cutoff_dt)
        .delete(synchronize_session=False)
    )

    db.commit()

    total = deleted_by_term + deleted_by_age
    remaining = db.query(func.count(SpeedGraderGrade.id)).scalar() or 0

    logger.info(
        "Prior-term grade purge: %d deleted (%d by term, %d by age), %d remaining",
        total, deleted_by_term, deleted_by_age, remaining,
    )

    return {
        "deleted": total,
        "deleted_by_term": deleted_by_term,
        "deleted_by_age": deleted_by_age,
        "remaining": remaining,
        "cutoff_date": cutoff.isoformat(),
        "stale_canvas_course_ids": stale_canvas_course_ids,
    }


@router.delete("/data/grades/comments")
def purge_old_comments(db: Session = Depends(get_db)):
    """Clear comment text from speedgrader_grades records older than 13 months.

    Retains the grade record (needed for sync history) but nulls the comment column,
    which may contain sensitive instructor feedback. Use this when full record deletion
    is not appropriate but comment retention is the specific concern — for example,
    when a student requests inspection of feedback from a prior term.
    """
    cutoff_dt = datetime.combine(
        date.today() - timedelta(days=_RETENTION_DAYS),
        datetime.min.time(),
    )

    cleared = (
        db.query(SpeedGraderGrade)
        .filter(
            SpeedGraderGrade.updated_at < cutoff_dt,
            SpeedGraderGrade.comment.isnot(None),
        )
        .update({"comment": None}, synchronize_session=False)
    )
    db.commit()

    logger.info("Comment purge: cleared %d comments on records older than 13 months", cleared)
    return {
        "comments_cleared": cleared,
        "cutoff_date": cutoff_dt.date().isoformat(),
    }
