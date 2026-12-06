# Project Echo — TRIVORA 2026

A starter implementation of an AI-powered organizational memory prototype.

## Included in this first milestone
- React dashboard
- PDF and TXT upload
- Text extraction and chunking
- SQLite knowledge storage
- Basic keyword-based retrieval
- Optional Gemini answer generation
- Source filename and section references

## Requirements
- Windows 10/11
- Node.js and npm
- Python 3.10+

## 1. Start the backend (PowerShell)

```powershell
cd PROJECT-ECHO\backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
```

Open `.env` and add your Gemini API key. The app can also run without a key using local retrieval fallback.

```powershell
uvicorn main:app --reload
```

Backend: http://127.0.0.1:8000  
API docs: http://127.0.0.1:8000/docs

## 2. Start the frontend (open a second PowerShell window)

```powershell
cd PROJECT-ECHO\frontend
npm install
npm run dev
```

Open the URL printed by Vite, normally http://localhost:5173.

## Gemini key
Create a key in Google AI Studio: https://aistudio.google.com/
Paste it only into `backend/.env`, never into frontend source code or GitHub.

## Important limitations of this starter
- Retrieval is keyword-overlap based, not yet vector semantic search.
- Scanned PDFs need OCR and are not supported in this first version.
- There is no authentication or role-based access yet.
- Do not upload confidential organizational information to this prototype.
- Before public deployment, add authentication, access controls, file validation, rate limiting, secret management and persistent cloud storage.

## Next milestone
Upgrade retrieval to embeddings/vector search and implement proactive Forgotten Knowledge Discovery.


## Important notes
- The frontend imports React explicitly to avoid the `React is not defined` runtime error.
- Gemini calls use the `client.models.generate_content` API.
- The default model in `.env.example` is `gemini-2.5-flash`; model availability depends on your Google AI Studio account and current API access.
- The initial retrieval implementation is keyword-based, not semantic vector search. The related excerpts are a basic forgotten-knowledge demonstration, not autonomous reasoning.


## Forgotten Knowledge Discovery upgrade

The upgrade adds:
- `POST /api/discover` endpoint.
- Local inverse-document-frequency weighted matching across stored chunks.
- A dedicated **Discover forgotten knowledge** action in the chat panel.
- Evidence cards showing source filename, section, shared terms, and a preview.
- Optional Gemini synthesis when the configured API key is available.
- Honest scope labels: cross-document vs same-document discovery.

Important: the local matching is a lightweight lexical/TF-IDF-style prototype, not vector embeddings. If only one PDF is uploaded, results are connections between sections of that PDF, not cross-document discoveries. Upload at least two distinct project reports to demonstrate cross-document matching. A match is a lead for human review, not proof that two records describe the same event or that a solution is valid.


## Knowledge Graph prototype

The Knowledge Graph button builds a document-to-concept graph from the text already stored in SQLite. It uses distinctive repeated terms to connect documents and concepts. These are keyword-overlap links, not verified entities or causal relationships. The graph does not alter or delete uploaded documents, the SQLite database, or the Gemini key.

After copying the upgrade files, restart the FastAPI backend and refresh the Vite frontend. The graph endpoint is `GET /api/knowledge-graph`.


## Knowledge Graph UI refinement

This update improves graph spacing and readability, adds concept/document search, zoom controls, connected-node highlighting, and a connection evidence panel with stored text section references. The underlying graph remains keyword-based.


## Decision Intelligence prototype

The Decision Intelligence module adds `GET /api/decisions` and a frontend panel. When Gemini is configured, it extracts only source-supported decisions and validates every cited source ID against stored chunks. Without Gemini, a conservative local fallback flags only explicit decision-language candidates for human review. Requirements, examples, and hypothetical scenarios should not be presented as decisions. Missing rationale and outcomes are shown as undocumented rather than inferred.
