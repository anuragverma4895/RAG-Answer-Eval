import json
import sqlite3
from datetime import datetime, timezone

from app.config import SQLITE_PATH


def connection():
    """Open a short-lived SQLite connection with a useful lock wait window."""
    db = sqlite3.connect(SQLITE_PATH, timeout=30)
    db.row_factory = sqlite3.Row
    return db


def _evaluation_from_row(row):
    item = dict(row)
    item["retrieved_documents"] = json.loads(item["retrieved_documents"])
    item["issues"] = json.loads(item["issues"])
    return item


def init_db():
    with connection() as db:
        db.execute("PRAGMA busy_timeout = 30000")
        db.execute("""CREATE TABLE IF NOT EXISTS documents (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            file_type TEXT NOT NULL,
            size_bytes INTEGER NOT NULL,
            chunks INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL
        )""")
        db.execute("""CREATE TABLE IF NOT EXISTS evaluations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            question TEXT NOT NULL,
            answer TEXT NOT NULL,
            retrieved_documents TEXT NOT NULL,
            answer_relevance INTEGER NOT NULL,
            faithfulness INTEGER NOT NULL,
            context_precision INTEGER NOT NULL,
            completeness INTEGER NOT NULL,
            overall_score INTEGER NOT NULL,
            verdict TEXT NOT NULL,
            reasoning TEXT NOT NULL,
            issues TEXT NOT NULL,
            latency_ms INTEGER NOT NULL,
            model TEXT NOT NULL,
            created_at TEXT NOT NULL
        )""")


def create_document(doc_id, name, file_type, size_bytes):
    now = datetime.now(timezone.utc).isoformat()
    with connection() as db:
        db.execute(
            "INSERT INTO documents(id,name,file_type,size_bytes,status,created_at) VALUES(?,?,?,?,?,?)",
            (doc_id, name, file_type, size_bytes, "processing", now),
        )


def update_document(doc_id, chunks, status):
    with connection() as db:
        db.execute(
            "UPDATE documents SET chunks=?, status=? WHERE id=?",
            (chunks, status, doc_id),
        )


def list_documents():
    with connection() as db:
        rows = db.execute(
            "SELECT id,name,file_type,size_bytes,chunks,status,created_at "
            "FROM documents ORDER BY created_at DESC"
        ).fetchall()
    return [dict(row) for row in rows]


def delete_document(doc_id):
    with connection() as db:
        db.execute("DELETE FROM documents WHERE id=?", (doc_id,))


def create_evaluation(question, answer, retrieved_documents, evaluation, latency_ms, model):
    now = datetime.now(timezone.utc).isoformat()
    with connection() as db:
        cursor = db.execute(
            """INSERT INTO evaluations
            (question,answer,retrieved_documents,answer_relevance,faithfulness,context_precision,
             completeness,overall_score,verdict,reasoning,issues,latency_ms,model,created_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                question,
                answer,
                json.dumps(retrieved_documents),
                evaluation["answer_relevance"],
                evaluation["faithfulness"],
                evaluation["context_precision"],
                evaluation["completeness"],
                evaluation["overall_score"],
                evaluation["verdict"],
                evaluation["reasoning"],
                json.dumps(evaluation.get("issues", [])),
                latency_ms,
                model,
                now,
            ),
        )
        return cursor.lastrowid


def list_evaluations(limit=20):
    with connection() as db:
        rows = db.execute(
            "SELECT id,question,answer,retrieved_documents,answer_relevance,faithfulness,"
            "context_precision,completeness,overall_score,verdict,reasoning,issues,latency_ms,model,created_at "
            "FROM evaluations ORDER BY id DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return [_evaluation_from_row(row) for row in rows]


def get_evaluation(evaluation_id):
    with connection() as db:
        row = db.execute(
            "SELECT id,question,answer,retrieved_documents,answer_relevance,faithfulness,"
            "context_precision,completeness,overall_score,verdict,reasoning,issues,latency_ms,model,created_at "
            "FROM evaluations WHERE id=?",
            (evaluation_id,),
        ).fetchone()
    return _evaluation_from_row(row) if row else None


def stats():
    with connection() as db:
        documents = db.execute(
            "SELECT COUNT(*),COALESCE(SUM(chunks),0) FROM documents WHERE status='indexed'"
        ).fetchone()
        evaluations = db.execute(
            "SELECT COUNT(*),COALESCE(AVG(overall_score),0),COALESCE(AVG(faithfulness),0),"
            "COALESCE(AVG(latency_ms),0) FROM evaluations"
        ).fetchone()
    return {
        "documents": documents[0],
        "chunks": documents[1],
        "evaluations": evaluations[0],
        "average_score": round(evaluations[1]),
        "groundedness": round(evaluations[2]),
        "average_latency_ms": round(evaluations[3]),
    }
