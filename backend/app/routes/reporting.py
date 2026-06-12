import io
import csv
import logging
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models import Course, Enrollment, Student, Assignment, Submission, GradeReport
from app.routes.grading import compute_module_completion, compute_grade_188, compute_grade_488

router = APIRouter()
logger = logging.getLogger(__name__)


def _build_report_rows(course: Course, db: Session):
    """Build grade report data for all enrolled students in a course."""
    enrollments = (
        db.query(Enrollment)
        .filter(Enrollment.course_id == course.id)
        .options(joinedload(Enrollment.student))
        .all()
    )

    rows = []
    for e in enrollments:
        student = e.student
        is_overridden = e.final_grade is not None

        if course.course_type == "188":
            completed, all_mods = compute_module_completion(e.student_id, course.id, db)
            grade_info = compute_grade_188(completed, all_mods, e.credit_hours)
            modules_completed = grade_info["modules_completed"]
            modules_needed = grade_info["modules_needed"]
            computed_grade = grade_info["grade"]
        else:
            grade_info = compute_grade_488(e.student_id, course.id, db)
            modules_completed = None
            modules_needed = None
            computed_grade = grade_info["grade"]

        effective_grade = e.final_grade if is_overridden else computed_grade

        rows.append({
            "name": student.name,
            "student_id": student.id,
            "canvas_user_id": student.canvas_user_id,
            "credit_hours": e.credit_hours,
            "modules_completed": modules_completed,
            "modules_needed": modules_needed,
            "grade": effective_grade,
            "is_overridden": is_overridden,
        })

    rows.sort(key=lambda r: (r["name"] or "").lower())
    return rows


@router.get("/courses/{course_id}/report/preview")
def report_preview(course_id: int, db: Session = Depends(get_db)):
    """Return JSON grade report preview for a course."""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    rows = _build_report_rows(course, db)

    total_pass = sum(1 for r in rows if r["grade"] == "P")
    total_no_pass = sum(1 for r in rows if r["grade"] == "NP")

    return {
        "course_id": course_id,
        "course_type": course.course_type,
        "students": rows,
        "summary": {
            "total_pass": total_pass,
            "total_no_pass": total_no_pass,
            "total": len(rows),
        },
    }


@router.get("/courses/{course_id}/report/export")
def report_export(course_id: int, db: Session = Depends(get_db)):
    """Export grade report as CSV file download."""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    rows = _build_report_rows(course, db)

    # Build CSV in memory
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Student Name", "Student ID", "Canvas User ID",
        "Credit Hours", "Modules Completed", "Modules Needed",
        "Grade", "Override",
    ])
    for r in rows:
        writer.writerow([
            r["name"],
            r["student_id"],
            r["canvas_user_id"],
            r["credit_hours"] if r["credit_hours"] is not None else "",
            r["modules_completed"] if r["modules_completed"] is not None else "",
            r["modules_needed"] if r["modules_needed"] is not None else "",
            r["grade"],
            "Yes" if r["is_overridden"] else "No",
        ])

    # Log export in grade_reports table
    report = GradeReport(
        course_id=course_id,
        term_id=course.term_id,
        report_type="csv_export",
    )
    db.add(report)
    db.commit()

    timestamp = datetime.utcnow().strftime("%Y%m%d_%H%M%S")
    filename = f"grade_report_{course_id}_{timestamp}.csv"

    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )
