import os
import re
import json
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import List

from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import fitz  # PyMuPDF

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "echo.db"
UPLOAD_DIR = BASE_DIR / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)

app = FastAPI(title="Project Echo API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def connect():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with connect() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS documents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                filename TEXT NOT NULL,
                stored_path TEXT NOT NULL,
                uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS chunks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                document_id INTEGER NOT NULL,
                chunk_index INTEGER NOT NULL,
                content TEXT NOT NULL,
                FOREIGN KEY(document_id) REFERENCES documents(id)
            )
        """)


def split_text(text: str, size: int = 900, overlap: int = 120) -> List[str]:
    clean = re.sub(r"\s+", " ", text).strip()

    if not clean:
        return []

    chunks = []
    start = 0

    while start < len(clean):
        end = min(start + size, len(clean))
        piece = clean[start:end].strip()

        if piece:
            chunks.append(piece)

        if end == len(clean):
            break

        start = max(0, end - overlap)

    return chunks


def extract_text(path: Path, suffix: str) -> str:
    if suffix == ".pdf":
        pages = []

        with fitz.open(path) as pdf:
            for page in pdf:
                pages.append(page.get_text())

        return "\n".join(pages)

    if suffix == ".txt":
        return path.read_text(
            encoding="utf-8",
            errors="ignore"
        )

    raise ValueError("Only PDF and TXT files are supported in this starter.")


RETRIEVAL_STOP_WORDS = {
    "the", "and", "for", "that", "with", "this", "from", "are", "was", "were",
    "have", "has", "had", "will", "would", "could", "should", "about", "into",
    "their", "there", "then", "than", "them", "they", "you", "your", "our", "can",
    "but", "all", "any", "how", "what", "when", "where", "which", "who", "why",
    "does", "did", "its", "also", "use", "using", "used", "each", "other", "more",
    "most", "some", "find", "explain", "describe", "tell", "show", "based", "document"
}


def _search_tokens(text: str):
    tokens = re.findall(r"[a-z0-9]{2,}", text.lower())
    return [t for t in tokens if t not in RETRIEVAL_STOP_WORDS]


def retrieve(question: str, limit: int = 5):
    """Rank chunks with IDF-weighted term coverage and reject weak matches."""

    query_tokens = _search_tokens(question)
    query_terms = set(query_tokens)

    if not query_terms:
        return []

    with connect() as conn:
        rows = conn.execute("""
            SELECT c.id AS chunk_id, c.content, c.chunk_index,
                   d.id AS document_id, d.filename
            FROM chunks c
            JOIN documents d ON d.id = c.document_id
        """).fetchall()

    if not rows:
        return []

    tokenized = [_search_tokens(row["content"]) for row in rows]

    doc_freq = {}

    for tokens in tokenized:
        for term in set(tokens):
            doc_freq[term] = doc_freq.get(term, 0) + 1

    import math

    total = len(rows)
    scored = []

    for row, tokens in zip(rows, tokenized):
        counts = {}

        for token in tokens:
            counts[token] = counts.get(token, 0) + 1

        present = query_terms.intersection(counts)

        if not present:
            continue

        weights = {
            term: math.log(
                1 + (total + 1) / (doc_freq.get(term, 0) + 1)
            )
            for term in query_terms
        }

        total_weight = sum(weights.values()) or 1.0
        coverage = sum(weights[t] for t in present) / total_weight

        repetition = (
            sum(min(counts[t], 3) - 1 for t in present)
            / max(len(query_terms) * 2, 1)
        )

        normalized_content = re.sub(
            r"\s+",
            " ",
            row["content"].lower()
        )

        phrase_bonus = (
            0.08
            if len(query_tokens) > 1
            and " ".join(query_tokens[:2]) in normalized_content
            else 0.0
        )

        score = (0.88 * coverage) + (0.08 * repetition) + phrase_bonus

        decision_intent = bool(re.search(
            r"\b(decision|decisions|decided|approved)\b|\bD[- ]?0?[1-9]\b",
            question,
            re.IGNORECASE
        ))

        rationale_intent = bool(re.search(
            r"\b(why|reason|reasons|rationale|because)\b",
            question,
            re.IGNORECASE
        ))

        decision_ids_in_chunk = re.findall(
            r"\bD[- ]?0?[1-9]\b",
            row["content"],
            re.IGNORECASE
        )

        if decision_intent and re.search(
            r"\b(decision|decisions|decided|agreed|approved)\b",
            row["content"],
            re.IGNORECASE
        ):
            score += 0.22

        if (
            decision_intent
            and len(set(
                x.upper().replace(" ", "-")
                for x in decision_ids_in_chunk
            )) >= 2
        ):
            score += 0.28

        if rationale_intent and re.search(
            r"\b(reason|because|so that|in order to|due to|postponed)\b",
            row["content"],
            re.IGNORECASE
        ):
            score += 0.14

        score = min(1.0, score)

        if score >= 0.12:
            scored.append({
                "source_id": int(row["chunk_id"]),
                "document_id": int(row["document_id"]),
                "content": row["content"],
                "filename": row["filename"],
                "chunk_index": int(row["chunk_index"]),
                "score": round(score, 4),
                "matched_terms": sorted(present)
            })

    scored.sort(
        key=lambda item: (
            item["score"],
            len(item["matched_terms"])
        ),
        reverse=True
    )

    selected = []
    per_document = {}

    for item in scored:
        doc_id = item["document_id"]

        if per_document.get(doc_id, 0) >= 3:
            continue

        selected.append(item)
        per_document[doc_id] = per_document.get(doc_id, 0) + 1

        if len(selected) >= limit:
            break

    return selected


# ---------------- FORGOTTEN KNOWLEDGE DISCOVERY ----------------

STOP_WORDS = {
    "the", "and", "for", "that", "with", "this", "from", "are", "was",
    "were", "have", "has", "had", "will", "would", "could", "should",
    "about", "into", "their", "there", "then", "than", "them", "they",
    "you", "your", "our", "can", "not", "but", "all", "any", "how",
    "what", "when", "where", "which", "who", "why", "does", "did",
    "its", "also", "such", "use", "using", "used", "each", "other",
    "more", "most", "some", "across", "between", "within", "based",
    "provide", "provides", "system", "document", "documents"
}


def discovery_tokens(text: str):
    tokens = re.findall(
        r"[a-zA-Z][a-zA-Z0-9_-]{2,}",
        text.lower()
    )

    return [t for t in tokens if t not in STOP_WORDS]


def discover_related(query: str, limit: int = 8):
    """
    Lightweight local discovery:
    - calculates inverse-document-frequency weighted term similarity;
    - returns evidence from distinct chunks;
    - deliberately labels same-document vs cross-document findings.
    This is transparent keyword/TF-IDF-style retrieval, not an embedding model.
    """

    query_tokens = discovery_tokens(query)

    if not query_tokens:
        return {
            "matches": [],
            "scope": "none",
            "document_count": 0
        }

    with connect() as conn:
        rows = conn.execute("""
            SELECT c.id AS chunk_id, c.content, c.chunk_index,
                   d.id AS document_id, d.filename
            FROM chunks c
            JOIN documents d ON d.id = c.document_id
        """).fetchall()

    if not rows:
        return {
            "matches": [],
            "scope": "none",
            "document_count": 0
        }

    tokenized = [
        discovery_tokens(row["content"])
        for row in rows
    ]

    doc_freq = {}

    for words in tokenized:
        for word in set(words):
            doc_freq[word] = doc_freq.get(word, 0) + 1

    total = len(rows)
    q_terms = set(query_tokens)
    matches = []

    for row, words in zip(rows, tokenized):
        word_set = set(words)
        shared = q_terms & word_set

        if not shared:
            continue

        weighted_shared = sum(
            (
                1 + __import__("math").log(
                    (total + 1) / (doc_freq.get(term, 0) + 1)
                )
            )
            for term in shared
        )

        weighted_query = sum(
            (
                1 + __import__("math").log(
                    (total + 1) / (doc_freq.get(term, 0) + 1)
                )
            )
            for term in q_terms
        )

        coverage = weighted_shared / max(weighted_query, 1e-9)
        density = len(shared) / max(len(word_set), 1)
        score = (0.82 * coverage) + (0.18 * density)

        if score >= 0.015:
            matches.append({
                "document_id": row["document_id"],
                "filename": row["filename"],
                "section": row["chunk_index"] + 1,
                "content": row["content"],
                "score": round(score, 4),
                "shared_terms": sorted(shared)[:10]
            })

    matches.sort(
        key=lambda item: item["score"],
        reverse=True
    )

    selected = []
    per_document = {}

    for item in matches:
        doc_id = item["document_id"]

        if per_document.get(doc_id, 0) >= 3:
            continue

        selected.append(item)
        per_document[doc_id] = per_document.get(doc_id, 0) + 1

        if len(selected) >= limit:
            break

    distinct_docs = {
        item["document_id"]
        for item in selected
    }

    scope = (
        "cross-document"
        if len(distinct_docs) > 1
        else "single-document" if selected else "none"
    )

    return {
        "matches": selected,
        "scope": scope,
        "document_count": len(distinct_docs)
    }


def generate_discovery_analysis(query: str, matches: list, scope: str):
    api_key = os.getenv("GEMINI_API_KEY", "").strip()

    if not api_key:
        return None

    context = "\n\n".join(
        f"[{m['filename']} | section {m['section']} | shared terms: {', '.join(m['shared_terms'])}]\n{m['content']}"
        for m in matches
    )

    prompt = f"""
You are Project Echo's Forgotten Knowledge Discovery engine.
The user describes a current issue, question, or topic. Analyze only the evidence excerpts.
Find useful historical connections, repeated concepts, possible earlier solutions,
and contradictions or changes only when the excerpts actually support them.

Do not claim that a solution exists unless an excerpt explicitly describes one.
Do not invent dates, teams, people, outcomes, or causal relationships.
Separate direct evidence from cautious interpretation.
Explain why each connection may be useful and cite filename and section.
If the evidence is from one document only, say that this is an intra-document connection,
not a cross-document discovery.

DISCOVERY SCOPE: {scope}
USER'S CURRENT ISSUE OR TOPIC:
{query}

EVIDENCE:
{context}

Return a concise, readable analysis with headings:
1. Most relevant historical knowledge
2. Connections and repeated ideas
3. Previously documented solution (only if explicitly present)
4. What is not established by the evidence
"""

    try:
        from google import genai

        client = genai.Client(api_key=api_key)

        result = client.interactions.create(
            model=os.getenv("GEMINI_MODEL", "gemini-3.8-flash"),
            input=prompt
        )

        return result.output_text or None

    except Exception:
        return None


@app.on_event("startup")
def startup():
    init_db()


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "service": "Project Echo API"
    }


@app.get("/api/documents")
def list_documents():
    with connect() as conn:
        rows = conn.execute("""
            SELECT d.id, d.filename, d.uploaded_at,
                   COUNT(c.id) AS chunks
            FROM documents d
            LEFT JOIN chunks c ON c.document_id = d.id
            GROUP BY d.id
            ORDER BY d.id DESC
        """).fetchall()

    return [dict(row) for row in rows]


@app.post("/api/upload")
async def upload_document(file: UploadFile = File(...)):
    original_name = Path(file.filename or "document").name
    suffix = Path(original_name).suffix.lower()

    if suffix not in {".pdf", ".txt"}:
        raise HTTPException(
            status_code=400,
            detail="Please upload a PDF or TXT file."
        )

    data = await file.read()

    if len(data) > 12 * 1024 * 1024:
        raise HTTPException(
            status_code=400,
            detail="File is too large. Maximum size is 12 MB."
        )

    safe_name = re.sub(
        r"[^a-zA-Z0-9._-]",
        "_",
        original_name
    )

    stored_path = UPLOAD_DIR / f"{os.urandom(4).hex()}_{safe_name}"
    stored_path.write_bytes(data)

    try:
        text = extract_text(stored_path, suffix)

    except Exception as exc:
        stored_path.unlink(missing_ok=True)

        raise HTTPException(
            status_code=400,
            detail=f"Could not read document: {exc}"
        )

    chunks = split_text(text)

    if not chunks:
        stored_path.unlink(missing_ok=True)

        raise HTTPException(
            status_code=400,
            detail="No readable text found. Scanned PDFs need OCR, which is not included in this first version."
        )

    with connect() as conn:
        cursor = conn.execute(
            "INSERT INTO documents (filename, stored_path) VALUES (?, ?)",
            (original_name, str(stored_path))
        )

        document_id = cursor.lastrowid

        conn.executemany(
            "INSERT INTO chunks (document_id, chunk_index, content) VALUES (?, ?, ?)",
            [
                (document_id, index, chunk)
                for index, chunk in enumerate(chunks)
            ]
        )

    return {
        "message": "Document added to Echo memory.",
        "document_id": document_id,
        "filename": original_name,
        "chunks_created": len(chunks)
    }


class AskRequest(BaseModel):
    question: str
@app.post("/api/ask")
def ask_echo(request: AskRequest):
    question = request.question.strip()

    if not question:
        raise HTTPException(
            status_code=400,
            detail="Please enter a question."
        )

    matches = retrieve(question, limit=6)

    if not matches:
        return {
            "answer": "I couldn't find sufficiently relevant evidence in the uploaded documents. Try using specific names, decisions, or phrases from your sources.",
            "sources": [],
            "mode": "retrieval-only",
            "citation_policy": "Only passages that meet the retrieval threshold are returned."
        }

    context = "\n\n".join(
        f"[SOURCE_ID:{m['source_id']} | FILE:{m['filename']} | SECTION:{m['chunk_index'] + 1} | RELEVANCE:{m['score']}]\n{m['content']}"
        for m in matches
    )

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    cited_matches = []

    if api_key:
        try:
            from google import genai

            client = genai.Client(api_key=api_key)

            prompt = f"""
You are Project Echo, an evidence-first organizational memory assistant.
Use ONLY the supplied source passages. Do not use outside knowledge.
Answer the question accurately and concisely. If evidence is insufficient, say so.
Do not invent facts, dates, reasons, names, or decisions.

When the user asks for multiple decisions, identify each distinct decision explicitly
recorded in the evidence and include its stated rationale when present.

For questions asking why, inspect the supplied passage for explicit reason, because,
due-to, postponed-because, or purpose statements before declaring the rationale missing.

CITATION RULES:
- Return source_ids ONLY for passages that directly support a factual claim in your answer.
- Do not cite a passage merely because it shares a keyword.
- If no passage supports the answer, return an empty source_ids array and say evidence is insufficient.
- Every cited ID must be copied exactly from SOURCE_ID labels below.

Return ONLY valid JSON in this shape:
{{"answer":"answer text with [1], [2] citation markers where appropriate","source_ids":[123]}}

SOURCE PASSAGES:
{context}

USER QUESTION:
{question}
"""

            result = client.interactions.create(
                model=os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite"),
                input=prompt
            )

            raw = (result.output_text or "").strip()

            raw = re.sub(
                r"^```(?:json)?\s*|\s*```$",
                "",
                raw,
                flags=re.IGNORECASE
            )

            parsed = json.loads(raw)

            answer = str(
                parsed.get("answer")
                or "The AI returned an empty response."
            )

            valid_ids = {
                m["source_id"]
                for m in matches
            }

            requested_ids = parsed.get("source_ids", [])
            cited_ids = set()

            for sid in requested_ids if isinstance(requested_ids, list) else []:
                try:
                    sid = int(sid)
                except (TypeError, ValueError):
                    continue

                if sid in valid_ids:
                    cited_ids.add(sid)

            cited_matches = [
                m for m in matches
                if m["source_id"] in cited_ids
            ]

            mode = "gemini-grounded"

            if not cited_matches:
                answer += (
                    "\n\nI couldn't verify a supporting passage "
                    "for this answer in the retrieved sources."
                )

        except Exception as exc:
            best = matches[0]

            answer = (
                "I couldn't complete AI citation verification. "
                "Here is the strongest locally retrieved passage; "
                "please verify it against the original document.\n\n"
                + best["content"]
            )

            cited_matches = [best]
            mode = "retrieval-fallback"

            print(
                f"[Ask Echo citation verification] {type(exc).__name__}: {exc}",
                flush=True
            )

    else:
        best = matches[0]

        answer = (
            "Gemini is not connected. Here is the strongest locally "
            "retrieved passage for manual review:\n\n"
            + best["content"]
        )

        cited_matches = [best]
        mode = "retrieval-only"

    sources = [
        {
            "source_id": m["source_id"],
            "filename": m["filename"],
            "section": m["chunk_index"] + 1,
            "relevance": round(m["score"], 3),
            "excerpt": m["content"][:900],
            "matched_terms": m["matched_terms"]
        }
        for m in cited_matches
    ]

    return {
        "answer": answer,
        "sources": sources,
        "mode": mode,
        "retrieved_count": len(matches),
        "verified_citation_count": len(sources),
        "citation_policy": (
            "References are restricted to source IDs explicitly selected "
            "by the model and validated against retrieved passages."
        )
    }


@app.post("/api/discover")
def discover_forgotten_knowledge(request: AskRequest):
    query = request.question.strip()

    if not query:
        raise HTTPException(
            status_code=400,
            detail="Describe the current issue or topic first."
        )

    result = discover_related(query, limit=8)
    matches = result["matches"]

    if not matches:
        return {
            "answer": "I could not find related stored knowledge for this topic yet. Try describing the problem with a few specific terms, or upload more project documents.",
            "discoveries": [],
            "sources": [],
            "scope": "none",
            "mode": "local-discovery"
        }

    analysis = generate_discovery_analysis(
        query,
        matches,
        result["scope"]
    )

    if analysis:
        answer = analysis
        mode = "gemini-discovery"

    else:
        if result["scope"] == "cross-document":
            intro = (
                "I found related evidence in more than one uploaded document. "
                "These are keyword/IDF-based connections that should be reviewed, "
                "not proof that the documents describe the same event."
            )
        else:
            intro = (
                "I found related sections in the same document. "
                "This is an intra-document connection; upload another project "
                "report to discover links across separate documents."
            )

        evidence_text = "\n\n".join(
            f"• {m['filename']} — section {m['section']}\n"
            f"Shared terms: {', '.join(m['shared_terms'])}\n"
            f"Excerpt: {m['content'][:420]}"
            for m in matches[:5]
        )

        answer = (
            intro
            + "\n\nRelevant stored knowledge:\n"
            + evidence_text
        )

        mode = "local-discovery"

    discoveries = [
        {
            "filename": m["filename"],
            "section": m["section"],
            "relevance": m["score"],
            "shared_terms": m["shared_terms"],
            "preview": m["content"][:320]
        }
        for m in matches
    ]

    sources = [
        {
            "filename": m["filename"],
            "section": m["section"],
            "relevance": m["score"]
        }
        for m in matches
    ]

    return {
        "answer": answer,
        "discoveries": discoveries,
        "sources": sources,
        "scope": result["scope"],
        "mode": mode
    }


# ---------------- KNOWLEDGE GRAPH (PROTOTYPE) ----------------

GRAPH_STOP_WORDS = STOP_WORDS | {
    "project", "echo", "team", "teams", "organization",
    "organizational", "information", "knowledge", "system",
    "data", "using", "used", "use", "make", "made", "also",
    "one", "two", "three", "new", "first", "second", "many",
    "much", "very", "may", "might", "must", "need", "needs",
    "able", "based", "including"
}


@app.get("/api/knowledge-graph")
def knowledge_graph():
    """
    Builds a transparent document-to-concept graph from stored text chunks.
    Concepts are frequent distinctive terms, not verified named entities.
    """

    with connect() as conn:
        rows = conn.execute("""
            SELECT d.id AS document_id, d.filename, c.id AS chunk_id,
                   c.chunk_index, c.content
            FROM documents d
            JOIN chunks c ON c.document_id = d.id
            ORDER BY d.id, c.chunk_index
        """).fetchall()

    if not rows:
        return {
            "nodes": [],
            "edges": [],
            "stats": {
                "documents": 0,
                "concepts": 0,
                "connections": 0
            },
            "method": "keyword-based document-to-concept graph"
        }

    per_doc = {}
    global_freq = {}

    for row in rows:
        terms = re.findall(
            r"[a-zA-Z][a-zA-Z0-9_-]{3,}",
            row["content"].lower()
        )

        terms = [
            t for t in terms
            if t not in GRAPH_STOP_WORDS and not t.isdigit()
        ]

        bucket = per_doc.setdefault(
            row["document_id"],
            {
                "filename": row["filename"],
                "terms": {},
                "chunks": {}
            }
        )

        for term in set(terms):
            bucket["terms"][term] = (
                bucket["terms"].get(term, 0) + 1
            )

            bucket["chunks"].setdefault(
                term,
                row["chunk_index"] + 1
            )

            global_freq[term] = global_freq.get(term, 0) + 1

    ranked = sorted(
        global_freq,
        key=lambda term: (
            sum(
                1 for data in per_doc.values()
                if term in data["terms"]
            ),
            global_freq[term],
            term
        ),
        reverse=True
    )[:18]

    doc_ids = list(per_doc.keys())[:12]

    nodes = []
    edges = []

    for doc_id in doc_ids:
        data = per_doc[doc_id]

        nodes.append({
            "id": f"doc-{doc_id}",
            "type": "document",
            "label": data["filename"][:34],
            "document_id": doc_id,
            "filename": data["filename"],
            "concept_count": sum(
                1 for term in ranked
                if term in data["terms"]
            )
        })

    for term in ranked:
        connected = []

        for doc_id in doc_ids:
            data = per_doc[doc_id]

            if term in data["terms"]:
                connected.append((doc_id, data))

        if not connected:
            continue

        concept_id = f"concept-{term}"

        nodes.append({
            "id": concept_id,
            "type": "concept",
            "label": term,
            "document_count": len(connected)
        })

        for doc_id, data in connected:
            edges.append({
                "source": f"doc-{doc_id}",
                "target": concept_id,
                "weight": data["terms"][term],
                "filename": data["filename"],
                "section": data["chunks"].get(term, 1)
            })

    concept_count = sum(
        1 for n in nodes
        if n["type"] == "concept"
    )

    return {
        "nodes": nodes,
        "edges": edges,
        "stats": {
            "documents": len(doc_ids),
            "concepts": concept_count,
            "connections": len(edges)
        },
        "method": "keyword-based document-to-concept graph"
    }
# ---------------- DECISION INTELLIGENCE ----------------

class DecisionItem(BaseModel):
    title: str
    decision: str
    rationale: str = ""
    outcome: str = ""
    status: str = "Unspecified"
    source_ids: List[int] = []


def _decision_evidence():
    with connect() as conn:
        rows = conn.execute("""
            SELECT c.id AS chunk_id, c.content, c.chunk_index,
                   d.id AS document_id, d.filename, d.uploaded_at
            FROM chunks c
            JOIN documents d ON d.id = c.document_id
            ORDER BY d.id, c.chunk_index
        """).fetchall()

    return [
        {
            "source_id": int(r["chunk_id"]),
            "document_id": int(r["document_id"]),
            "filename": r["filename"],
            "uploaded_at": r["uploaded_at"],
            "section": int(r["chunk_index"]) + 1,
            "content": r["content"]
        }
        for r in rows
    ]


def _local_decision_candidates(evidence):
    patterns = [
        r"\b(?:we|the team|the organization|management)\s+(?:have\s+)?(?:decided|agreed|approved|selected|chose|adopted)\b",
        r"\bdecision\s+(?:was|is)\s+to\b",
        r"\b(?:it was|we were)\s+decided\s+that\b",
        r"\b(?:will|shall)\s+(?:use|adopt|implement|migrate|switch|select)\b"
    ]

    results = []
    seen = set()

    for item in evidence:
        sentences = re.split(
            r"(?<=[.!?])\s+",
            item["content"]
        )

        for sentence in sentences:
            sentence = sentence.strip()

            if len(sentence) < 35 or len(sentence) > 700:
                continue

            if not any(
                re.search(pattern, sentence, re.IGNORECASE)
                for pattern in patterns
            ):
                continue

            key = re.sub(r"\W+", "", sentence.lower())

            if key in seen:
                continue

            seen.add(key)

            results.append({
                "title": "Possible documented decision",
                "decision": sentence,
                "rationale": "The source does not state a clear reason in this passage.",
                "outcome": "Outcome not documented in this passage.",
                "status": "Candidate · needs review",
                "sources": [{
                    "filename": item["filename"],
                    "section": item["section"],
                    "excerpt": sentence
                }]
            })

            if len(results) >= 20:
                return results

    return results


def get_decision_intelligence(evidence):
    api_key = os.getenv("GEMINI_API_KEY", "").strip()

    if not api_key:
        return None

    excerpts = "\n\n".join(
        f"[SOURCE_ID:{x['source_id']} | FILE:{x['filename']} | SECTION:{x['section']}]\n{x['content']}"
        for x in evidence[:80]
    )

    prompt = f"""
You are Project Echo's Decision Intelligence engine.

Extract ONLY decisions that are explicitly stated or clearly documented
in the supplied source excerpts.

Do not treat project requirements, suggestions, examples, hypothetical
scenarios, or instructions in a challenge specification as decisions.

Do not invent people, dates, reasons, status, or outcomes.

For each decision, provide:
- title: short neutral title
- decision: what was decided, using faithful wording
- rationale: only the reason explicitly supported; otherwise empty string
- outcome: only a documented outcome; otherwise empty string
- status: one of "Approved", "Implemented", "Proposed",
  "Reversed", or "Unspecified", only if evidence supports it
- source_ids: list of SOURCE_ID integers supporting this decision

Return ONLY valid JSON in this exact shape:
{{"decisions":[{{"title":"...","decision":"...","rationale":"","outcome":"","status":"Unspecified","source_ids":[1]}}]}}

If there are no explicit decisions, return {{"decisions":[]}}.

SOURCE EXCERPTS:
{excerpts}
"""

    try:
        from google import genai

        client = genai.Client(api_key=api_key)

        result = client.interactions.create(
            model=os.getenv("GEMINI_MODEL", "gemini-3.8-flash"),
            input=prompt
        )

        raw = (result.output_text or "").strip()

        raw = re.sub(
            r"^```(?:json)?\s*|\s*```$",
            "",
            raw,
            flags=re.IGNORECASE
        )

        parsed = json.loads(raw)

        if (
            not isinstance(parsed, dict)
            or not isinstance(parsed.get("decisions"), list)
        ):
            return None

        by_id = {
            x["source_id"]: x
            for x in evidence
        }

        validated = []

        for item in parsed["decisions"][:30]:
            if not isinstance(item, dict):
                continue

            source_rows = []

            for sid in item.get("source_ids", []):
                try:
                    source = by_id.get(int(sid))
                except (TypeError, ValueError):
                    source = None

                if source:
                    source_rows.append({
                        "filename": source["filename"],
                        "section": source["section"],
                        "excerpt": source["content"][:650]
                    })

            if not source_rows:
                continue

            validated.append({
                "title": str(
                    item.get("title") or "Documented decision"
                )[:120],
                "decision": str(
                    item.get("decision") or ""
                )[:1200],
                "rationale": str(
                    item.get("rationale") or ""
                )[:900],
                "outcome": str(
                    item.get("outcome") or ""
                )[:900],
                "status": str(
                    item.get("status") or "Unspecified"
                )[:40],
                "sources": source_rows
            })

        return validated

    except Exception as exc:
        print(
            f"[Decision Intelligence Gemini Error] {type(exc).__name__}: {exc}",
            flush=True
        )
        return None


@app.get("/api/decisions")
def decision_intelligence():
    evidence = _decision_evidence()

    if not evidence:
        return {
            "decisions": [],
            "summary": "No documents are available yet. Upload readable PDF or TXT sources to begin.",
            "method": "source-grounded extraction",
            "ai_enabled": bool(
                os.getenv("GEMINI_API_KEY", "").strip()
            )
        }

    ai_decisions = get_decision_intelligence(evidence)

    if ai_decisions is not None:
        return {
            "decisions": ai_decisions,
            "summary": (
                f"Found {len(ai_decisions)} source-supported decision(s)."
                if ai_decisions else
                "No explicit organizational decisions were found in the uploaded passages. Requirements, examples, and hypothetical scenarios are not counted as decisions."
            ),
            "method": "Gemini source-grounded extraction",
            "ai_enabled": True
        }

    candidates = _local_decision_candidates(evidence)

    return {
        "decisions": candidates,
        "summary": (
            f"Found {len(candidates)} possible decision candidate(s). Review each source passage before treating it as an actual decision."
            if candidates else
            "No explicit decision-language candidates were found. This local fallback is conservative and may miss decisions expressed indirectly."
        ),
        "method": "local explicit-language fallback",
        "ai_enabled": False
    }


# ---------------- MEMORY EVOLUTION & CONFLICT DETECTION ----------------

def get_memory_evolution(evidence):
    """Compare passages and independently verify every finding citation."""

    api_key = os.getenv("GEMINI_API_KEY", "").strip()

    if not api_key:
        return None

    selected = evidence[:160]

    if len({
        item.get("document_id")
        for item in selected
    }) < 2:
        return []

    excerpts = "\n\n".join(
        f"[SOURCE_ID:{item['source_id']} | DOCUMENT_ID:{item['document_id']} "
        f"| FILE:{item['filename']} | SECTION:{item['section']} "
        f"| UPLOADED_AT:{item.get('uploaded_at') or 'unknown'}]\n"
        f"{item['content']}"
        for item in selected
    )

    prompt = f'''
You are Project Echo's evidence-first Memory Evolution engine.

Compare related statements across the supplied source passages.
Identify only relationships that the text explicitly supports.

ALLOWED FINDING TYPES:

- "conflict": two sources make materially incompatible claims about the same subject.
- "updated_information": a source explicitly says a previous fact, process, or decision
  was changed, replaced, or superseded.
- "potentially_outdated": a source explicitly says an earlier instruction or solution
  is obsolete, deprecated, replaced, or no longer valid.
- "confirmation": a later dated source explicitly reports that an earlier decision,
  planned feature, or solution was implemented, tested, or confirmed.
- "unchanged_decision": a later source explicitly says an earlier decision remains
  current, unchanged, retained, or has not been changed.
- "future_proposal": a source explicitly describes a possible future option or proposal
  that is conditional, postponed, or not yet approved/implemented.
- "unresolved_risk": a risk is explicitly identified and another source explicitly
  says it remains open, unresolved, unmitigated, or still requires follow-up.

STRICT RULES:

1. Every finding must cite at least TWO distinct SOURCE_IDs from TWO different
   DOCUMENT_IDs.
2. Every cited source must directly support the finding.
3. Do not add a source merely because it shares a keyword.
4. Compare actual event/decision dates written in passages.
5. UPLOADED_AT is storage metadata and must never be treated as event date.
6. A future possibility or recommendation is not an approved decision.
7. A confirmation requires explicit evidence of implementation, testing,
   completion, or successful operation.
8. An unchanged decision requires explicit language that it remains current,
   retained, unchanged, or no change was approved.
9. An unresolved risk requires explicit evidence that it remains open.
10. Different approaches are not automatically conflicts.
11. Do not invent dates, people, owners, outcomes, impact, or resolutions.
12. Do not force all categories to appear.
13. Human review is always required.

Return ONLY valid JSON:

{{
  "findings": [
    {{
      "type": "confirmation",
      "title": "Short neutral title",
      "description": "What the sources explicitly establish.",
      "why_it_matters": "Practical implication or empty string.",
      "review_status": "needs_human_review",
      "source_ids": [12, 34]
    }}
  ]
}}

SOURCE PASSAGES:
{excerpts}
'''

    try:
        from google import genai

        client = genai.Client(api_key=api_key)

        result = client.interactions.create(
            model=os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite"),
            input=prompt
        )

        raw = (result.output_text or "").strip()

        raw = re.sub(
            r"^```(?:json)?\s*|\s*```$",
            "",
            raw,
            flags=re.IGNORECASE
        ).strip()

        if not raw.startswith("{"):
            first = raw.find("{")
            last = raw.rfind("}")

            if first >= 0 and last > first:
                raw = raw[first:last + 1]

        parsed = json.loads(raw)

        if (
            not isinstance(parsed, dict)
            or not isinstance(parsed.get("findings"), list)
        ):
            raise ValueError(
                "Gemini response did not contain a findings array."
            )

        by_id = {
            int(item["source_id"]): item
            for item in selected
        }

        allowed_types = {
            "conflict",
            "updated_information",
            "potentially_outdated",
            "confirmation",
            "unchanged_decision",
            "future_proposal",
            "unresolved_risk"
        }

        # Prepare candidate citations for independent verification.
        verification_items = []

        for index, finding in enumerate(parsed["findings"][:40]):

            if not isinstance(finding, dict):
                continue

            finding_type = str(
                finding.get("type") or ""
            ).strip()

            if finding_type not in allowed_types:
                continue

            raw_ids = finding.get("source_ids", [])

            if not isinstance(raw_ids, list):
                continue

            candidate_sources = []
            candidate_seen = set()

            for sid in raw_ids:
                try:
                    source_id = int(sid)
                except (TypeError, ValueError):
                    continue

                item = by_id.get(source_id)

                if item is None or source_id in candidate_seen:
                    continue

                candidate_seen.add(source_id)

                candidate_sources.append({
                    "source_id": source_id,
                    "document_id": int(item["document_id"]),
                    "filename": item["filename"],
                    "section": int(item["section"]),
                    "content": item["content"]
                })

            if len(candidate_sources) >= 2:
                verification_items.append({
                    "finding_index": index,
                    "type": finding_type,
                    "title": str(finding.get("title") or ""),
                    "description": str(finding.get("description") or ""),
                    "sources": candidate_sources
                })

        if not verification_items:
            return []

        # SECOND GEMINI CALL: independently audit citation relevance.
        verification_prompt = f'''
You are Project Echo's independent citation auditor.

For each proposed finding, inspect every candidate source passage separately.

Return only source IDs that provide direct textual evidence for the
specific finding.

A passage is NOT supporting evidence merely because it shares a topic
or keyword.

It must support the actual relationship type and specific claim.

Examples:
- A confirmation needs evidence of implementation or testing.
- An unchanged decision needs explicit retention or no-change evidence.
- A future proposal needs explicit conditional, postponed, or not-approved evidence.
- A conflict needs evidence of incompatible claims about the same subject.
- An unresolved risk needs explicit evidence that it remains unresolved.

Do not infer support from silence, upload dates, or general project context.

Do not add IDs. Use only IDs listed for that finding.

Exclude unrelated or partially relevant passages.

If fewer than two sources from different documents directly support a finding,
return only the genuinely supporting IDs. The application will discard
findings that do not meet the evidence requirement.

Return ONLY valid JSON:

{{"verified":[
    {{"finding_index":0,"supporting_source_ids":[12,34]}}
]}}

PROPOSED FINDINGS AND CANDIDATE SOURCES:

{json.dumps(verification_items, ensure_ascii=False)}
'''

        verification_result = client.interactions.create(
            model=os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite"),
            input=verification_prompt
        )

        verification_raw = (
            verification_result.output_text or ""
        ).strip()

        verification_raw = re.sub(
            r"^```(?:json)?\s*|\s*```$",
            "",
            verification_raw,
            flags=re.IGNORECASE
        ).strip()

        if not verification_raw.startswith("{"):
            first = verification_raw.find("{")
            last = verification_raw.rfind("}")

            if first >= 0 and last > first:
                verification_raw = verification_raw[first:last + 1]

        verification_parsed = json.loads(verification_raw)

        if (
            not isinstance(verification_parsed, dict)
            or not isinstance(verification_parsed.get("verified"), list)
        ):
            raise ValueError(
                "Citation auditor did not return a verified array."
            )

        verified_by_index = {}

        for result_item in verification_parsed["verified"]:

            if not isinstance(result_item, dict):
                continue

            try:
                finding_index = int(
                    result_item.get("finding_index")
                )
            except (TypeError, ValueError):
                continue

            ids = result_item.get(
                "supporting_source_ids",
                []
            )

            if isinstance(ids, list):
                verified_by_index[finding_index] = ids

        validated = []
        seen_findings = set()

        for verification_item in verification_items:

            finding_index = verification_item["finding_index"]
            finding = parsed["findings"][finding_index]

            verified_ids = verified_by_index.get(
                finding_index,
                []
            )

            verified_id_set = set()

            for sid in verified_ids:
                try:
                    verified_id_set.add(int(sid))
                except (TypeError, ValueError):
                    continue

            candidate_ids = {
                source["source_id"]
                for source in verification_item["sources"]
            }

            # A verifier cannot introduce new source IDs.
            verified_id_set &= candidate_ids

            source_rows = []

            for source in verification_item["sources"]:

                source_id = source["source_id"]

                if source_id not in verified_id_set:
                    continue

                item = by_id[source_id]

                source_rows.append({
                    "source_id": source_id,
                    "document_id": int(item["document_id"]),
                    "filename": item["filename"],
                    "section": int(item["section"]),
                    "uploaded_at": item.get("uploaded_at"),
                    "excerpt": str(item["content"])[:900]
                })

            # Require two verified chunks from two different documents.
            if len(source_rows) < 2:
                continue

            if len({
                row["document_id"]
                for row in source_rows
            }) < 2:
                continue

            finding_type = verification_item["type"]

            title = str(
                finding.get("title")
                or "Knowledge relationship requiring review"
            )[:140]

            description = str(
                finding.get("description") or ""
            )[:1600]

            if not description.strip():
                continue

            dedupe_key = (
                finding_type,
                title.casefold(),
                tuple(sorted(
                    row["source_id"]
                    for row in source_rows
                ))
            )

            if dedupe_key in seen_findings:
                continue

            seen_findings.add(dedupe_key)

            validated.append({
                "type": finding_type,
                "title": title,
                "description": description,
                "why_it_matters": str(
                    finding.get("why_it_matters") or ""
                )[:900],
                "review_status": "needs_human_review",
                "sources": source_rows
            })

        return validated

    except Exception as exc:
        print(
            f"[Memory Evolution Gemini Error] {type(exc).__name__}: {exc}",
            flush=True
        )
        return None
# ---------------- MEMORY EVOLUTION API ----------------

@app.get("/api/memory-evolution")
def memory_evolution():
    evidence = _decision_evidence()

    if not evidence:
        return {
            "findings": [],
            "summary": "No stored passages are available yet. Upload at least two documents to compare organizational knowledge.",
            "method": "no-evidence",
            "ai_enabled": bool(
                os.getenv("GEMINI_API_KEY", "").strip()
            ),
            "documents_compared": 0
        }

    document_count = len({
        item["document_id"]
        for item in evidence
    })

    if document_count < 2:
        return {
            "findings": [],
            "summary": "Upload at least two documents to compare knowledge across documents. One document is not enough to establish cross-document conflicts or updates.",
            "method": "insufficient-documents",
            "ai_enabled": bool(
                os.getenv("GEMINI_API_KEY", "").strip()
            ),
            "documents_compared": document_count
        }

    findings = get_memory_evolution(evidence)

    if findings is None:
        return {
            "findings": [],
            "summary": "Gemini analysis or citation verification could not be completed. No findings have been asserted; check the backend terminal for the Memory Evolution Gemini Error.",
            "method": "analysis-unavailable",
            "ai_enabled": bool(
                os.getenv("GEMINI_API_KEY", "").strip()
            ),
            "documents_compared": document_count
        }

    return {
        "findings": findings,
        "summary": (
            f"Found {len(findings)} independently citation-checked knowledge change(s) requiring human review."
            if findings else
            "No findings passed the independent citation verification and cross-document evidence requirements."
        ),
        "method": "Gemini source-grounded comparison with independent citation verification",
        "ai_enabled": True,
        "documents_compared": document_count
    }


# ---------------- DECISION TIMELINE ----------------

def _parse_explicit_timeline_date(value):
    """
    Accept only unambiguous full dates.
    Partial dates and relative phrases are excluded.
    """

    if not isinstance(value, str):
        return None

    value = value.strip()

    formats = (
        "%Y-%m-%d",
        "%d-%m-%Y",
        "%d/%m/%Y",
        "%Y/%m/%d",
        "%B %d, %Y",
        "%b %d, %Y",
        "%d %B %Y",
        "%d %b %Y",
    )

    for fmt in formats:
        try:
            return datetime.strptime(
                value,
                fmt
            ).date().isoformat()

        except ValueError:
            continue

    return None


def _timeline_focused_excerpt(content, date_evidence, window=350):
    """Return a short source excerpt around the exact date quotation."""
    content = str(content or "")
    date_evidence = str(date_evidence or "").strip()

    if not content or not date_evidence:
        return content[:700]

    position = content.casefold().find(date_evidence.casefold())

    if position < 0:
        return content[:700]

    start = max(0, position - window)
    end = min(len(content), position + len(date_evidence) + window)

    excerpt = content[start:end].strip()

    if start > 0:
        excerpt = "..." + excerpt

    if end < len(content):
        excerpt += "..."

    return excerpt


def _timeline_derived_status(event_type, source_text):
    """
    Avoid treating a recorded decision as a completed implementation.
    Status is deliberately conservative.
    """
    source_text = str(source_text or "").casefold()

    if event_type == "decision":
        return "Recorded"

    if event_type == "issue":
        return "Identified"

    if event_type == "reversal":
        return "Reversed"

    if event_type == "update":
        return "Recorded"

    if event_type == "milestone":
        completion_patterns = (
            r"\bcompleted\b",
            r"\bsuccessfully\b",
            r"\bverified\b",
            r"\bfinished\b",
            r"\bdelivered\b",
            r"\bimplemented\b",
            r"\bpassed testing\b",
            r"\btests? completed\b",
            r"\bconfirmed\b",
            r"\bdid not create another\b",
        )

        if any(re.search(pattern, source_text) for pattern in completion_patterns):
            return "Completed"

        return "Recorded"

    return "Recorded"


def get_decision_timeline(evidence):
    """
    Extract explicitly dated organizational events.
    Validate source IDs and exact date quotations.
    Upload timestamps are never used as event dates.
    """

    api_key = os.getenv("GEMINI_API_KEY", "").strip()

    if not api_key:
        return None

    selected = evidence[:100]

    excerpts = "\n\n".join(
        f"[SOURCE_ID:{item['source_id']} | FILE:{item['filename']} | SECTION:{item['section']}]\n"
        f"{item['content']}"
        for item in selected
    )

    prompt = f"""
You are Project Echo's Decision Timeline engine.

Extract a chronological history of explicitly dated organizational events
from the supplied source passages.

Allowed event_type values:

- "decision": a documented decision or approval
- "issue": a problem, defect, risk, or failure identified
- "update": information explicitly updated or superseded
- "reversal": a decision explicitly reversed or withdrawn
- "milestone": a dated project achievement or completed activity

STRICT RULES:

1. Include only events with an explicit full calendar date stated in the source.
2. Do not use document upload dates or file metadata as event dates.
3. Do not infer dates from context, sequence, relative phrases, or current date.
4. Classify a problem discovered during testing as "issue", not "milestone".
5. A decision being recorded does not mean its implementation is completed.
6. Use "milestone" only for an actual dated achievement or completed activity.
7. A proposed future action is not a completed milestone.
8. Use "update" when a dated source explicitly reports a change in project information or status.
9. Use "reversal" only when a decision is explicitly reversed or withdrawn.
10. date_evidence must be an exact short quotation copied from the source passage
    and must contain the full date.
11. date must be normalized as YYYY-MM-DD and supported by date_evidence.
12. Every event must cite one or more SOURCE_ID values that directly support
    both the event and its date.
13. Prefer the smallest number of source IDs that fully supports the event.
14. Do not combine unrelated events into one event.
15. Do not invent outcomes, people, reasons, or impact.
16. If no explicitly dated events exist, return an empty events array.

Return ONLY valid JSON in this exact structure:

{{
  "events": [
    {{
      "date": "2026-01-26",
      "date_evidence": "Issue I-01 — 26 January 2026",
      "event_type": "issue",
      "title": "Duplicate ticket submissions",
      "description": "Faithful concise description of what the source records.",
      "source_ids": [16]
    }}
  ]
}}

SOURCE PASSAGES:
{excerpts}
"""

    try:
        from google import genai

        client = genai.Client(api_key=api_key)

        result = client.interactions.create(
            model=os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite"),
            input=prompt
        )

        raw = (result.output_text or "").strip()

        raw = re.sub(
            r"^```(?:json)?\s*|\s*```$",
            "",
            raw,
            flags=re.IGNORECASE
        ).strip()

        if not raw.startswith("{"):
            first = raw.find("{")
            last = raw.rfind("}")

            if first >= 0 and last > first:
                raw = raw[first:last + 1]

        parsed = json.loads(raw)

        if (
            not isinstance(parsed, dict)
            or not isinstance(parsed.get("events"), list)
        ):
            raise ValueError(
                "Gemini response did not contain an events array."
            )

        by_id = {
            item["source_id"]: item
            for item in selected
        }

        allowed_types = {
            "decision",
            "issue",
            "update",
            "reversal",
            "milestone"
        }

        validated = []
        seen = set()

        for event in parsed["events"][:60]:

            if not isinstance(event, dict):
                continue

            event_type = str(
                event.get("event_type") or ""
            ).strip().lower()

            if event_type not in allowed_types:
                continue

            normalized_date = _parse_explicit_timeline_date(
                str(event.get("date") or "")
            )

            date_evidence = str(
                event.get("date_evidence") or ""
            ).strip()

            if not normalized_date or not date_evidence:
                continue

            raw_source_ids = event.get("source_ids", [])

            if not isinstance(raw_source_ids, list):
                continue

            source_rows = []
            source_texts = []
            seen_source_ids = set()

            for sid in raw_source_ids:

                try:
                    source_id = int(sid)
                except (TypeError, ValueError):
                    continue

                if source_id in seen_source_ids:
                    continue

                item = by_id.get(source_id)

                if not item:
                    continue

                content = str(item.get("content") or "")

                # Require the exact date quotation in every cited passage.
                if date_evidence.casefold() not in content.casefold():
                    continue

                seen_source_ids.add(source_id)
                source_texts.append(content)

                source_rows.append({
                    "source_id": source_id,
                    "filename": item["filename"],
                    "section": item["section"],
                    "excerpt": _timeline_focused_excerpt(
                        content,
                        date_evidence
                    )
                })

            if not source_rows:
                continue

            title = str(
                event.get("title") or ""
            ).strip()

            description = str(
                event.get("description") or ""
            ).strip()

            if not title or not description:
                continue

            key = (
                normalized_date,
                event_type,
                title.casefold()
            )

            if key in seen:
                continue

            seen.add(key)

            combined_source_text = "\n".join(source_texts)

            validated.append({
                "date": normalized_date,
                "date_evidence": date_evidence[:160],
                "event_type": event_type,
                "title": title[:140],
                "description": description[:1200],
                "status": _timeline_derived_status(
                    event_type,
                    combined_source_text
                ),
                "sources": source_rows
            })

        validated.sort(
            key=lambda item: (
                item["date"],
                item["title"].casefold()
            )
        )

        return validated

    except Exception as exc:
        print(
            f"[Decision Timeline Gemini Error] {type(exc).__name__}: {exc}",
            flush=True
        )

        return None


@app.get("/api/decision-timeline")
def decision_timeline():
    evidence = _decision_evidence()

    if not evidence:
        return {
            "events": [],
            "summary": "No stored passages are available yet. Upload documents containing explicitly dated decisions, updates, or milestones.",
            "method": "no-evidence",
            "ai_enabled": bool(
                os.getenv("GEMINI_API_KEY", "").strip()
            ),
            "documents_compared": 0
        }

    document_count = len({
        item["document_id"]
        for item in evidence
    })

    events = get_decision_timeline(evidence)

    if events is None:
        return {
            "events": [],
            "summary": "Gemini timeline extraction could not be completed. No timeline events have been asserted; check the backend terminal for the Decision Timeline Gemini Error.",
            "method": "analysis-unavailable",
            "ai_enabled": bool(
                os.getenv("GEMINI_API_KEY", "").strip()
            ),
            "documents_compared": document_count
        }

    return {
        "events": events,
        "summary": (
            f"Found {len(events)} explicitly dated, source-supported event(s)."
            if events else
            "No explicitly dated decisions, issues, updates, reversals, or milestones were found. Undated information is not assigned an invented date."
        ),
        "method": "Gemini source-grounded timeline with validated evidence",
        "ai_enabled": True,
        "documents_compared": document_count
    }
