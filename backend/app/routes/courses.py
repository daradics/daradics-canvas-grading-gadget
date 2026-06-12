from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import func
from app.database import get_db
from app.models import Course, Enrollment, Term
from pydantic import BaseModel
from typing import Optional

router = APIRouter()


class CourseCreate(BaseModel):
    canvas_course_id: int
    name: str
    course_code: Optional[str] = None
    course_type: Optional[str] = None
    credit_options: Optional[str] = None
    term_id: Optional[int] = None


@router.get("/courses")
def list_courses(term_id: Optional[int] = None, db: Session = Depends(get_db)):
    query = db.query(Course)
    if term_id is not None:
        query = query.filter(Course.term_id == term_id)
    courses = query.all()
    result = []
    for c in courses:
        student_count = db.query(func.count(Enrollment.id)).filter(
            Enrollment.course_id == c.id
        ).scalar()
        term_name = None
        if c.term_id:
            term = db.query(Term).filter(Term.id == c.term_id).first()
            term_name = term.name if term else None
        result.append({
            "id": c.id,
            "canvas_course_id": c.canvas_course_id,
            "name": c.name,
            "course_code": c.course_code,
            "course_type": c.course_type,
            "credit_options": c.credit_options,
            "term_id": c.term_id,
            "term_name": term_name,
            "is_active": c.is_active,
            "student_count": student_count,
            "last_synced_at": str(c.last_synced_at) if c.last_synced_at else None,
            "created_at": str(c.created_at),
        })
    return result


@router.post("/courses")
def create_course(course: CourseCreate, db: Session = Depends(get_db)):
    db_course = Course(
        canvas_course_id=course.canvas_course_id,
        name=course.name,
        course_code=course.course_code,
        course_type=course.course_type,
        credit_options=course.credit_options,
        term_id=course.term_id,
    )
    db.add(db_course)
    db.commit()
    db.refresh(db_course)
    return {
        "id": db_course.id,
        "canvas_course_id": db_course.canvas_course_id,
        "name": db_course.name,
        "course_type": db_course.course_type,
        "is_active": db_course.is_active,
    }


@router.get("/courses/{course_id}")
def get_course(course_id: int, db: Session = Depends(get_db)):
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")
    return {
        "id": course.id,
        "canvas_course_id": course.canvas_course_id,
        "name": course.name,
        "course_code": course.course_code,
        "course_type": course.course_type,
        "credit_options": course.credit_options,
        "term_id": course.term_id,
        "is_active": course.is_active,
        "last_synced_at": str(course.last_synced_at) if course.last_synced_at else None,
        "created_at": str(course.created_at),
    }
