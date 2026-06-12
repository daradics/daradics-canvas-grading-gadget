import os
import asyncio
import logging
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload
from pydantic import BaseModel
from typing import Optional
import json
import httpx

import io
import csv

from fastapi.responses import StreamingResponse

from app.database import get_db
from app.models import Course, Enrollment, Assignment, Submission, GradeReport, GradeSyncLog, StudentSettings, Term

router = APIRouter()
logger = logging.getLogger(__name__)

CANVAS_BASE_URL = os.getenv("CANVAS_BASE_URL", "https://your-institution.instructure.com/api/v1")
RATE_LIMIT_DELAY = 0.4


def compute_module_completion(student_id: int, course_id: int, db: Session):
    """Compute which modules are complete for a student."""
    assignments = db.query(Assignment).filter(
        Assignment.course_id == course_id,
        Assignment.module_number.isnot(None),
    ).all()

    submissions = db.query(Submission).filter(
        Submission.student_id == student_id,
        Submission.assignment_id.in_([a.id for a in assignments]),
    ).all() if assignments else []

    sub_lookup = {}
    for s in submissions:
        submitted = s.workflow_state not in ("unsubmitted", None) or s.submitted_at is not None
        sub_lookup[s.assignment_id] = submitted

    # Group by module
    modules = {}
    for a in assignments:
        if a.module_number not in modules:
            modules[a.module_number] = []
        modules[a.module_number].append(a.id)

    completed_modules = []
    for mod_num, asgn_ids in sorted(modules.items()):
        if all(sub_lookup.get(aid, False) for aid in asgn_ids):
            completed_modules.append(mod_num)

    return completed_modules, sorted(modules.keys())


def compute_grade_188(completed_modules, all_modules, credit_hours):
    """Compute Pass/No Pass for 188 based on credit tier."""
    count = len(completed_modules)

    if credit_hours == 2:
        # 2-credit: 3+ modules, must include Module 1 and 8
        needed = 3
        has_required = 1 in completed_modules and 8 in completed_modules
        grade = "P" if count >= needed and has_required else "NP"
    else:
        # 1-credit and 4-credit: 6+ of 8 modules
        needed = 6
        grade = "P" if count >= needed else "NP"

    return {
        "grade": grade,
        "modules_completed": count,
        "modules_needed": needed,
        "total_modules": len(all_modules),
    }


def compute_grade_488(student_id: int, course_id: int, db: Session):
    """Compute Pass/No Pass for 488 based on report submission."""
    assignments = db.query(Assignment).filter(
        Assignment.course_id == course_id
    ).all()

    for a in assignments:
        sub = db.query(Submission).filter(
            Submission.student_id == student_id,
            Submission.assignment_id == a.id,
        ).first()
        if sub and (sub.workflow_state not in ("unsubmitted", None) or sub.submitted_at):
            return {"grade": "P", "report_submitted": True}

    return {"grade": "NP", "report_submitted": False}


@router.get("/courses/{course_id}/grades")
def get_course_grades(course_id: int, db: Session = Depends(get_db)):
    """Get computed grades for all students in a course."""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    enrollments = (
        db.query(Enrollment)
        .filter(Enrollment.course_id == course_id)
        .options(joinedload(Enrollment.student))
        .all()
    )

    grades = []
    for e in enrollments:
        if course.course_type == "188":
            completed, all_mods = compute_module_completion(e.student_id, course_id, db)
            grade_info = compute_grade_188(completed, all_mods, e.credit_hours)
        else:
            grade_info = compute_grade_488(e.student_id, course_id, db)

        grades.append({
            "enrollment_id": e.id,
            "student_id": e.student_id,
            "name": e.student.name,
            "credit_hours": e.credit_hours,
            "grade_override": e.final_grade,
            **grade_info,
        })

    return {"course_id": course_id, "course_type": course.course_type, "grades": grades}


class GradeOverride(BaseModel):
    grade: str  # "P" or "NP"


@router.put("/grades/{enrollment_id}")
def override_grade(enrollment_id: int, override: GradeOverride, db: Session = Depends(get_db)):
    """Manual grade override for an enrollment."""
    enrollment = db.query(Enrollment).filter(Enrollment.id == enrollment_id).first()
    if not enrollment:
        raise HTTPException(status_code=404, detail="Enrollment not found")

    enrollment.final_grade = override.grade
    db.commit()
    return {"enrollment_id": enrollment_id, "grade": override.grade, "message": "Grade override applied"}


@router.get("/courses/{course_id}/grades/sync-preview")
def sync_preview(course_id: int, db: Session = Depends(get_db)):
    """Preview what grades would change if synced to Canvas."""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    enrollments = (
        db.query(Enrollment)
        .filter(Enrollment.course_id == course_id)
        .options(joinedload(Enrollment.student))
        .all()
    )

    students = []
    unchanged = 0
    np_to_p = 0
    p_to_np = 0

    for e in enrollments:
        if course.course_type == "188":
            completed, all_mods = compute_module_completion(e.student_id, course_id, db)
            grade_info = compute_grade_188(completed, all_mods, e.credit_hours)
        else:
            grade_info = compute_grade_488(e.student_id, course_id, db)

        computed_grade = e.final_grade or grade_info["grade"]
        # Normalize Canvas grade format to local P/NP/I for comparison
        _canvas_current = e.current_grade or ""
        _c = _canvas_current.strip().lower()
        if _c in ("complete", "pass", "p"):
            normalized_current = "P"
        elif _c in ("fail", "np", "f"):
            normalized_current = "NP"
        elif _c == "incomplete":
            normalized_current = "I"
        else:
            normalized_current = e.current_grade or "—"
        current_grade = normalized_current
        would_change = current_grade != computed_grade

        if not would_change:
            unchanged += 1
        elif computed_grade == "P":
            np_to_p += 1
        else:
            p_to_np += 1

        students.append({
            "enrollment_id": e.id,
            "name": e.student.name,
            "current_grade": current_grade,
            "computed_grade": computed_grade,
            "would_change": would_change,
        })

    students.sort(key=lambda s: s["name"])

    return {
        "students": students,
        "summary": {
            "unchanged": unchanged,
            "np_to_p": np_to_p,
            "p_to_np": p_to_np,
            "total": len(students),
        },
    }


@router.get("/courses/{course_id}/grades/sync-history")
def sync_history(course_id: int, db: Session = Depends(get_db)):
    """Get recent grade sync history."""
    logs = (
        db.query(GradeSyncLog)
        .filter(GradeSyncLog.course_id == course_id)
        .order_by(GradeSyncLog.synced_at.desc())
        .limit(20)
        .all()
    )
    return [
        {
            "id": l.id,
            "total_synced": l.total_synced,
            "total_changed": l.total_changed,
            "synced_at": str(l.synced_at),
        }
        for l in logs
    ]


@router.post("/courses/{course_id}/grades/sync")
async def sync_grades_to_canvas(course_id: int, db: Session = Depends(get_db)):
    """Push computed grades to Canvas via API."""
    token = os.getenv("CANVAS_API_TOKEN", "")
    if not token or token == "your_canvas_api_token_here":
        raise HTTPException(status_code=400, detail="Canvas API token not configured")

    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    enrollments = (
        db.query(Enrollment)
        .filter(Enrollment.course_id == course_id)
        .options(joinedload(Enrollment.student))
        .all()
    )

    # Find the final grade assignment in Canvas (or use course posting)
    results = []
    async with httpx.AsyncClient(timeout=15.0) as client:
        for e in enrollments:
            if course.course_type == "188":
                completed, all_mods = compute_module_completion(e.student_id, course_id, db)
                grade_info = compute_grade_188(completed, all_mods, e.credit_hours)
            else:
                grade_info = compute_grade_488(e.student_id, course_id, db)

            effective_grade = e.final_grade or grade_info["grade"]

            # Map local P/NP/I to Canvas override_grade values
            grade_map = {"P": "pass", "NP": "fail", "I": "incomplete"}
            canvas_grade = grade_map.get(effective_grade, effective_grade)

            try:
                # Post grade override to Canvas
                # Note: requires "Allow Final Grade Override" enabled in course gradebook settings
                response = await client.put(
                    f"{CANVAS_BASE_URL}/courses/{course.canvas_course_id}/enrollments/{e.canvas_enrollment_id}",
                    headers={"Authorization": f"Bearer {token}"},
                    json={"enrollment": {"override_grade": canvas_grade}},
                )

                status = "synced" if response.status_code in (200, 201) else "failed"
                results.append({
                    "student_id": e.student_id,
                    "canvas_user_id": e.student.canvas_user_id,
                    "name": e.student.name,
                    "grade": effective_grade,
                    "status": status,
                })

                if status == "synced":
                    e.synced_at = datetime.utcnow()

                logger.info("Grade sync %s for canvas_user_id %s: %s", status, e.student.canvas_user_id, effective_grade)

            except Exception as ex:
                logger.error("Grade sync failed for canvas_user_id %s: %s", e.student.canvas_user_id, str(ex))
                results.append({
                    "student_id": e.student_id,
                    "canvas_user_id": e.student.canvas_user_id if e.student else None,
                    "name": e.student.name,
                    "grade": effective_grade,
                    "status": "failed",
                    "error": str(ex),
                })

            await asyncio.sleep(RATE_LIMIT_DELAY)

    db.commit()

    # Log the report
    report = GradeReport(
        course_id=course_id,
        report_type="canvas_sync",
        generated_by="instructor",
    )
    db.add(report)
    db.commit()

    synced = len([r for r in results if r["status"] == "synced"])
    failed = len([r for r in results if r["status"] == "failed"])

    # Log sync to GradeSyncLog
    changes = [
        {"canvas_user_id": r["canvas_user_id"], "old_grade": "—", "new_grade": r["grade"]}
        for r in results if r["status"] == "synced"
    ]
    sync_log = GradeSyncLog(
        course_id=course_id,
        changes_json=json.dumps(changes),
        total_synced=synced,
        total_changed=synced,
    )
    db.add(sync_log)
    db.commit()

    return {"synced": synced, "failed": failed, "total": len(results), "results": results}


# --- Term-to-term course migration ---

class MigrateSettingsRequest(BaseModel):
    source_course_id: int  # local DB id of the course to copy FROM


@router.post("/courses/{target_course_id}/migrate-settings")
def migrate_course_settings(
    target_course_id: int,
    req: MigrateSettingsRequest,
    db: Session = Depends(get_db),
):
    """Copy course preferences and student settings from a prior term's course.

    Copies: course_type, credit_options.
    Also copies StudentSettings for any students enrolled in both courses
    (matched by canvas_user_id).
    """
    source = db.query(Course).filter(Course.id == req.source_course_id).first()
    if not source:
        raise HTTPException(status_code=404, detail="Source course not found")

    target = db.query(Course).filter(Course.id == target_course_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="Target course not found")

    # Copy course-level settings
    changed = []
    if source.course_type and target.course_type != source.course_type:
        target.course_type = source.course_type
        changed.append("course_type")
    if source.credit_options and target.credit_options != source.credit_options:
        target.credit_options = source.credit_options
        changed.append("credit_options")

    # Copy student settings (credit_hours, student_group) for overlapping students
    source_settings = db.query(StudentSettings).filter(
        StudentSettings.canvas_course_id == source.canvas_course_id
    ).all()

    settings_copied = 0
    for ss in source_settings:
        existing = db.query(StudentSettings).filter(
            StudentSettings.canvas_user_id == ss.canvas_user_id,
            StudentSettings.canvas_course_id == target.canvas_course_id,
        ).first()

        if not existing:
            new_setting = StudentSettings(
                canvas_user_id=ss.canvas_user_id,
                canvas_course_id=target.canvas_course_id,
                credit_hours=ss.credit_hours,
                student_group=ss.student_group,
            )
            db.add(new_setting)
            settings_copied += 1
        else:
            # Only overwrite if target has no value set
            if existing.credit_hours is None and ss.credit_hours is not None:
                existing.credit_hours = ss.credit_hours
                settings_copied += 1
            if existing.student_group is None and ss.student_group is not None:
                existing.student_group = ss.student_group

    db.commit()

    return {
        "source": {"id": source.id, "name": source.name, "course_code": source.course_code},
        "target": {"id": target.id, "name": target.name, "course_code": target.course_code},
        "settings_copied": changed,
        "student_settings_copied": settings_copied,
        "source_student_settings_total": len(source_settings),
    }


@router.get("/courses/{course_id}/migrate-candidates")
def get_migration_candidates(course_id: int, db: Session = Depends(get_db)):
    """List courses from other terms that could be migration sources.

    Returns courses with matching course_type or course_code pattern,
    ordered by most recent first.
    """
    target = db.query(Course).filter(Course.id == course_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="Course not found")

    # Find courses from other terms with similar course codes
    candidates = db.query(Course).filter(
        Course.id != course_id,
        Course.term_id != target.term_id if target.term_id else True,
    ).all()

    result = []
    for c in candidates:
        # Check for code similarity (e.g., both contain "188" or "488")
        code_match = False
        if target.course_type and c.course_type == target.course_type:
            code_match = True
        elif target.course_code and c.course_code:
            # Match on base course pattern (your institution's course prefixes)
            for pattern in ["188", "488"]:
                if pattern in (target.course_code or "") and pattern in (c.course_code or ""):
                    code_match = True
                    break

        settings_count = db.query(StudentSettings).filter(
            StudentSettings.canvas_course_id == c.canvas_course_id
        ).count()

        term = db.query(Term).filter(Term.id == c.term_id).first() if c.term_id else None

        result.append({
            "id": c.id,
            "name": c.name,
            "course_code": c.course_code,
            "course_type": c.course_type,
            "term_name": term.name if term else None,
            "code_match": code_match,
            "student_settings_count": settings_count,
        })

    # Sort: matching codes first, then by id descending (most recent)
    result.sort(key=lambda x: (-x["code_match"], -x["id"]))
    return result


# --- Registrar grade export ---

@router.get("/courses/{course_id}/grades/registrar-export")
def registrar_grade_export(course_id: int, db: Session = Depends(get_db)):
    """Export grades in registrar-upload format (CSV).

    Columns: Last Name, First Name, UO ID, Course Code, Section, Grade, Credit Hours
    Requires active session with student data loaded from Canvas.
    """
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    enrollments = (
        db.query(Enrollment)
        .filter(Enrollment.course_id == course_id)
        .options(joinedload(Enrollment.student))
        .all()
    )

    if not enrollments:
        raise HTTPException(
            status_code=400,
            detail="No enrollments loaded. Sync this course from Canvas first."
        )

    term = db.query(Term).filter(Term.id == course.term_id).first() if course.term_id else None

    # Parse course code and section number
    # course_code is clean (e.g., "DEPT 188"), section is in name
    # e.g., name="DEPT 188 (Spring 2026; 12345) INTL: ..." -> section="12345"
    import re
    course_code = course.course_code or course.name
    section = ""
    section_match = re.search(r';\s*(\d+)\)', course.name or "")
    if section_match:
        section = section_match.group(1)
    elif "(" in course_code and ")" in course_code:
        # Fallback: section in course_code like "DEPT 188 (001)"
        code_match = re.search(r'\((\d+)\)', course_code)
        if code_match:
            section = code_match.group(1)
            course_code = course_code[:course_code.index("(")].strip()

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Last Name", "First Name", "Student ID", "Course",
        "Section", "Grade", "Credit Hours", "Term",
    ])

    for e in enrollments:
        if not e.student:
            continue

        # Compute grade
        if course.course_type == "188":
            completed, all_mods = compute_module_completion(e.student_id, course_id, db)
            grade_info = compute_grade_188(completed, all_mods, e.credit_hours)
        else:
            grade_info = compute_grade_488(e.student_id, course_id, db)

        effective_grade = e.final_grade or grade_info["grade"]

        # Parse name into last, first
        name = e.student.sortable_name or e.student.name
        if "," in name:
            last_name, first_name = [n.strip() for n in name.split(",", 1)]
        else:
            parts = name.rsplit(" ", 1)
            first_name = parts[0] if len(parts) > 1 else name
            last_name = parts[1] if len(parts) > 1 else ""

        writer.writerow([
            last_name,
            first_name,
            e.student.canvas_user_id,
            course_code,
            section,
            effective_grade,
            e.credit_hours or "",
            term.name if term else "",
        ])

    output.seek(0)
    safe_code = (course.course_code or "course").replace(" ", "_").replace("/", "_")
    filename = f"grades_{safe_code}_{datetime.utcnow().strftime('%Y%m%d')}.csv"

    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )
