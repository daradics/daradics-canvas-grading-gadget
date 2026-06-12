from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload
from pydantic import BaseModel
from typing import Optional
from app.database import get_db
from app.models import Student, Enrollment, Course, Submission, StudentSettings

router = APIRouter()


class EnrollmentUpdate(BaseModel):
    credit_hours: Optional[int] = None
    student_group: Optional[str] = None
    metadata_json: Optional[str] = None


@router.get("/courses/{course_id}/students")
def list_course_students(course_id: int, db: Session = Depends(get_db)):
    """Get student roster for a course with enrollment details."""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")

    enrollments = (
        db.query(Enrollment)
        .filter(Enrollment.course_id == course_id)
        .options(joinedload(Enrollment.student))
        .all()
    )

    return [
        {
            "enrollment_id": e.id,
            "student_id": e.student.id,
            "canvas_user_id": e.student.canvas_user_id,
            "name": e.student.name,
            "sortable_name": e.student.sortable_name,
            "email": e.student.email,
            "enrollment_status": e.enrollment_status,
            "credit_hours": e.credit_hours,
            "student_group": e.student_group,
            "current_score": e.current_score,
            "current_grade": e.current_grade,
            "final_score": e.final_score,
            "final_grade": e.final_grade,
        }
        for e in enrollments
    ]


@router.get("/students/{student_id}")
def get_student_detail(student_id: int, db: Session = Depends(get_db)):
    """Get student detail with all submissions."""
    student = db.query(Student).filter(Student.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found")

    enrollments = (
        db.query(Enrollment)
        .filter(Enrollment.student_id == student_id)
        .options(joinedload(Enrollment.course))
        .all()
    )

    submissions = (
        db.query(Submission)
        .filter(Submission.student_id == student_id)
        .options(joinedload(Submission.assignment))
        .all()
    )

    return {
        "id": student.id,
        "canvas_user_id": student.canvas_user_id,
        "name": student.name,
        "sortable_name": student.sortable_name,
        "email": student.email,
        "enrollments": [
            {
                "enrollment_id": e.id,
                "course_id": e.course.id,
                "course_name": e.course.name,
                "enrollment_status": e.enrollment_status,
                "credit_hours": e.credit_hours,
            }
            for e in enrollments
        ],
        "submissions": [
            {
                "id": s.id,
                "assignment_id": s.assignment_id,
                "assignment_name": s.assignment.name,
                "score": s.score,
                "grade": s.grade,
                "submitted_at": str(s.submitted_at) if s.submitted_at else None,
                "workflow_state": s.workflow_state,
                "late": s.late,
                "missing": s.missing,
            }
            for s in submissions
        ],
    }


@router.put("/enrollments/{enrollment_id}")
def update_enrollment(enrollment_id: int, update: EnrollmentUpdate, db: Session = Depends(get_db)):
    """Update enrollment details (credit hours, student group, metadata).

    Also persists to student_settings so values survive session resets.
    """
    enrollment = db.query(Enrollment).filter(Enrollment.id == enrollment_id).first()
    if not enrollment:
        raise HTTPException(status_code=404, detail="Enrollment not found")

    if update.credit_hours is not None:
        enrollment.credit_hours = update.credit_hours
    if update.student_group is not None:
        enrollment.student_group = update.student_group
    if update.metadata_json is not None:
        enrollment.metadata_json = update.metadata_json

    # Persist to student_settings for cross-session durability
    student = db.query(Student).filter(Student.id == enrollment.student_id).first()
    course = db.query(Course).filter(Course.id == enrollment.course_id).first()
    if student and course:
        settings = db.query(StudentSettings).filter(
            StudentSettings.canvas_user_id == student.canvas_user_id,
            StudentSettings.canvas_course_id == course.canvas_course_id,
        ).first()

        if not settings:
            settings = StudentSettings(
                canvas_user_id=student.canvas_user_id,
                canvas_course_id=course.canvas_course_id,
            )
            db.add(settings)

        if update.credit_hours is not None:
            settings.credit_hours = update.credit_hours
        if update.student_group is not None:
            settings.student_group = update.student_group
        if update.metadata_json is not None:
            settings.metadata_json = update.metadata_json

    db.commit()
    return {
        "enrollment_id": enrollment.id,
        "credit_hours": enrollment.credit_hours,
        "student_group": enrollment.student_group,
        "message": "Enrollment updated (persisted across sessions)",
    }
