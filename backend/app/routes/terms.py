from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import Term
from pydantic import BaseModel
from typing import Optional
from datetime import date

router = APIRouter()


class TermCreate(BaseModel):
    name: str
    canvas_term_id: Optional[int] = None
    start_date: Optional[date] = None
    end_date: Optional[date] = None


@router.get("/terms")
def list_terms(db: Session = Depends(get_db)):
    terms = db.query(Term).all()
    return [{"id": t.id, "name": t.name, "canvas_term_id": t.canvas_term_id,
             "start_date": str(t.start_date) if t.start_date else None,
             "end_date": str(t.end_date) if t.end_date else None,
             "is_active": t.is_active, "created_at": str(t.created_at)} for t in terms]


@router.post("/terms")
def create_term(term: TermCreate, db: Session = Depends(get_db)):
    db_term = Term(name=term.name, canvas_term_id=term.canvas_term_id,
                   start_date=term.start_date, end_date=term.end_date)
    db.add(db_term)
    db.commit()
    db.refresh(db_term)
    return {"id": db_term.id, "name": db_term.name, "is_active": db_term.is_active}


class TermUpdate(BaseModel):
    start_date: Optional[date] = None
    end_date: Optional[date] = None


@router.put("/terms/{term_id}")
def update_term(term_id: int, update: TermUpdate, db: Session = Depends(get_db)):
    term = db.query(Term).filter(Term.id == term_id).first()
    if not term:
        raise HTTPException(status_code=404, detail="Term not found")
    if update.start_date is not None:
        term.start_date = update.start_date
    if update.end_date is not None:
        term.end_date = update.end_date
    db.commit()
    return {"id": term.id, "name": term.name, "start_date": str(term.start_date), "end_date": str(term.end_date)}


@router.post("/terms/sync-dates-from-dashboard")
def sync_dates_from_dashboard(db: Session = Depends(get_db)):
    """Pull term dates from Dashboard's academic calendar week files."""
    import json, os, glob
    from datetime import timedelta

    calendars_dir = os.path.join(
        os.path.expanduser("~"), "Development", "Dashboard-of-our-Dreams",
        "src", "server", "data", "calendars"
    )

    if not os.path.isdir(calendars_dir):
        raise HTTPException(status_code=404, detail=f"Calendars directory not found: {calendars_dir}")

    # Scan week files for academic_calendar data
    terms_found = {}  # label -> weeks list (keep the most complete one)
    for filepath in sorted(glob.glob(os.path.join(calendars_dir, "week-*.json")), reverse=True):
        try:
            with open(filepath) as f:
                data = json.load(f)
            terms_data = data.get("special", {}).get("academic_calendar", {}).get("terms", [])
            for td in terms_data:
                label = td.get("label", "")
                weeks = td.get("weeks", [])
                if label and weeks and label not in terms_found:
                    terms_found[label] = weeks
        except (json.JSONDecodeError, KeyError):
            continue

    if not terms_found:
        raise HTTPException(status_code=404, detail="No academic calendar terms found in Dashboard week files")

    def parse_md(md_str, year):
        parts = md_str.split("/")
        return date(year, int(parts[0]), int(parts[1]))

    updated = []
    current_year = date.today().year

    for label, weeks in terms_found.items():
        first_date_str = weeks[0].get("date")
        last_date_str = weeks[-1].get("date")
        if not first_date_str or not last_date_str:
            continue

        from datetime import timedelta
        start = parse_md(first_date_str, current_year)
        end = parse_md(last_date_str, current_year) + timedelta(days=6)

        # Match to a local term by season + year
        season = None
        for s in ["Spring", "Summer", "Fall", "Winter"]:
            if s.lower() in label.lower():
                season = s
                break

        if season:
            term_name_pattern = f"{season} {current_year}"
            db_term = db.query(Term).filter(Term.name == term_name_pattern).first()
            if db_term:
                db_term.start_date = start
                db_term.end_date = end
                updated.append({"term": db_term.name, "start_date": str(start), "end_date": str(end)})

    db.commit()
    return {"updated": updated}


@router.post("/terms/{term_id}/archive")
def archive_term(term_id: int, db: Session = Depends(get_db)):
    term = db.query(Term).filter(Term.id == term_id).first()
    if not term:
        raise HTTPException(status_code=404, detail="Term not found")
    term.is_active = False
    db.commit()
    return {"id": term.id, "name": term.name, "is_active": term.is_active}
