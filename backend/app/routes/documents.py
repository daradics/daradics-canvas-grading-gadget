import os
import logging
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from sqlalchemy.orm import Session
from docx import Document as DocxDocument

from app.database import get_db

router = APIRouter()
logger = logging.getLogger(__name__)

UPLOAD_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)


@router.post("/documents/upload")
async def upload_document(
    file: UploadFile = File(...),
    student_id: int = Form(...),
    db: Session = Depends(get_db),
):
    """Upload a Word document (.docx) for text extraction."""
    if not file.filename.endswith(".docx"):
        raise HTTPException(status_code=400, detail="Only .docx files are accepted")

    content = await file.read()
    if len(content) == 0:
        raise HTTPException(status_code=400, detail="File is empty")

    # Save file
    filename = f"student_{student_id}_{file.filename}"
    filepath = os.path.join(UPLOAD_DIR, filename)
    with open(filepath, "wb") as f:
        f.write(content)

    # Extract text
    try:
        doc = DocxDocument(filepath)
        text = "\n\n".join([p.text for p in doc.paragraphs if p.text.strip()])
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not read document: {str(e)}")

    # Store document reference in a simple way - use the file path
    doc_id = student_id  # Use student_id as doc reference for simplicity

    logger.info("Document uploaded for student %d: %s (%d chars)", student_id, filename, len(text))

    return {
        "id": doc_id,
        "filename": filename,
        "student_id": student_id,
        "text_length": len(text),
        "text_preview": text[:200] + "..." if len(text) > 200 else text,
    }


@router.get("/documents/{student_id}/text")
def get_document_text(student_id: int):
    """Get extracted text from an uploaded document."""
    # Find the most recent upload for this student
    for filename in sorted(os.listdir(UPLOAD_DIR), reverse=True):
        if filename.startswith(f"student_{student_id}_"):
            filepath = os.path.join(UPLOAD_DIR, filename)
            try:
                doc = DocxDocument(filepath)
                text = "\n\n".join([p.text for p in doc.paragraphs if p.text.strip()])
                return {"student_id": student_id, "filename": filename, "text": text}
            except Exception as e:
                raise HTTPException(status_code=500, detail=f"Error reading document: {str(e)}")

    raise HTTPException(status_code=404, detail="No document found for this student")
