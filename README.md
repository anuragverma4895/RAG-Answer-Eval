# RAG Answer Eval

RAG Answer Eval is a web app for exploring how well a retrieval-augmented generation (RAG) system answers questions from your own documents. Upload source files, ask a question, inspect the passages used, and review an automated quality evaluation.

The app is intended for local experiments and trusted single-workspace deployments. It does not include user accounts or access controls. Do not expose it publicly with private documents or secrets unless you add suitable protection in your deployment environment.

## What it does

- Accepts PDF, TXT, and Markdown documents.
- Extracts text, splits it into overlapping chunks, and indexes those chunks for semantic search.
- Retrieves relevant passages and asks Google Gemini to produce an answer grounded in those passages.
- Evaluates the answer for relevance, faithfulness, context precision, and completeness.
- Saves documents and run history in SQLite, and vectors in ChromaDB.
- Shows source passages, scores, latency, and recent run history in a React interface.

Evaluation scores are model-generated signals. They can be wrong or vary between runs, so review the answer and source passages yourself. Scanned image-only PDFs are not OCR processed.

## How a question is answered

```mermaid
flowchart LR
    A[PDF, TXT, Markdown] --> B[Extract and chunk text]
    B --> C[ONNX MiniLM embeddings]
    C --> D[ChromaDB]
    E[Question] --> F[Embed question]
    F --> D
    D --> G[Relevant source passages]
    G --> H[Gemini answer]
    H --> I[Gemini quality evaluation]
    I --> J[SQLite run history]
```

The answer and evaluation requests are separate Gemini calls. The API returns the retrieved passages alongside the answer so you can inspect its sources.

## Technology

| Area | Technology |
|---|---|
| Frontend | React 18, Vite, Lucide React |
| API | FastAPI, Pydantic, Uvicorn |
| Answer generation and evaluation | Google Gemini API (`gemini-2.5-flash` by default) |
| Embeddings | ChromaDB ONNX Runtime `all-MiniLM-L6-v2` encoder |
| Vector storage | ChromaDB persistent collection with cosine distance |
| Metadata and run history | SQLite |
| PDF text extraction | pypdf |
| Deployment | Docker, Render Blueprint |

## Project layout

```text
.
├── backend/
│   ├── app/
│   │   ├── routes/             # Document, RAG, evaluation, and stats endpoints
│   │   ├── services/           # Chunking, embeddings, Gemini, storage, vector search
│   │   ├── config.py           # Environment configuration and data paths
│   │   ├── main.py             # FastAPI application and static frontend serving
│   │   └── schemas.py          # API request and response models
│   ├── tests/                  # Backend unit and API tests
│   ├── requirements.txt        # Runtime Python dependencies
│   └── requirements-dev.txt    # Runtime dependencies plus test tools
├── frontend/
│   ├── src/main.jsx            # React application
│   ├── src/styles.css          # Application styles
│   ├── package.json
│   └── package-lock.json
├── .env.example                # Local configuration template
├── Dockerfile                  # Builds frontend and runs the API
└── render.yaml                 # Render service and persistent disk settings
```

## Requirements

- Python 3.11 or newer
- Node.js 20 or newer and npm
- A Google Gemini API key ([create one in Google AI Studio](https://aistudio.google.com/apikey))

The embedding model is downloaded the first time a document is indexed or a question is searched. This needs internet access and uses roughly 80–90 MB of model data.

## Run locally

### 1. Clone and configure

```bash
git clone https://github.com/anuragverma4895/RAG-Answer-Eval.git
cd RAG-Answer-Eval
```

Copy `.env.example` to `.env` in the repository root, then set `GEMINI_API_KEY`:

```env
GEMINI_API_KEY=your_gemini_api_key
```

PowerShell users can copy the template with:

```powershell
Copy-Item .env.example .env
```

Keep `.env` private. It is ignored by Git.

### 2. Install backend dependencies

From the repository root:

```bash
python -m venv .venv
python -m pip install --upgrade pip
python -m pip install -r backend/requirements-dev.txt
```

On Windows PowerShell, use the virtual environment executable directly:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt
```

### 3. Install frontend dependencies

```bash
cd frontend
npm ci
cd ..
```

### 4. Start the API and frontend

Open two terminals in the repository root.

Terminal 1, backend:

```bash
cd backend
../.venv/bin/python -m uvicorn app.main:app --reload
```

For Windows PowerShell:

```powershell
Set-Location backend
..\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

Terminal 2, frontend:

```bash
cd frontend
npm run dev
```

Open <http://localhost:5173>. Vite forwards `/api` requests to the backend at `http://127.0.0.1:8000`.

| Address | Purpose |
|---|---|
| <http://localhost:5173> | Web interface |
| <http://localhost:8000/docs> | Interactive API documentation |
| <http://localhost:8000/api/health> | API health status |

## Configuration

The API loads settings from the repository-root `.env` file and process environment variables. Relative storage paths are resolved from the repository root.

| Variable | Meaning | Default |
|---|---|---|
| `GEMINI_API_KEY` | Google Gemini API key | Empty; required for answers and evaluations |
| `GEMINI_MODEL` | Gemini model name | `gemini-2.5-flash` |
| `VECTOR_DB_PATH` | ChromaDB data directory | `./backend/data/chroma` |
| `SQLITE_PATH` | SQLite database file | `./backend/data/rag_eval.db` |
| `CHUNK_SIZE` | Maximum chunk length in characters | `800` |
| `CHUNK_OVERLAP` | Characters repeated between adjacent chunks | `150` |
| `TOP_K` | Default retrieved chunk count (1–10) | `5` |
| `SIMILARITY_THRESHOLD` | Minimum cosine similarity (0–1) | `0.25` |
| `MAX_UPLOAD_MB` | Maximum size of one uploaded file | `15` |

Local SQLite and ChromaDB data is stored under `backend/data/` by default and is excluded from Git.

## API overview

All API routes use the `/api` prefix. Interactive request and response schemas are available at `/docs` while the backend is running.

| Method | Route | Description |
|---|---|---|
| `GET` | `/api/health` | Check that the API is responding |
| `GET` | `/api/stats` | Read document and evaluation summary metrics |
| `GET` | `/api/documents` | List documents and indexing status |
| `POST` | `/api/documents/upload` | Upload a file using multipart field `file` |
| `DELETE` | `/api/documents/{document_id}` | Delete a document and its indexed vectors |
| `POST` | `/api/rag/query` | Retrieve passages, generate an answer, and evaluate it |
| `GET` | `/api/evaluations` | List the latest 20 saved runs |
| `GET` | `/api/evaluations/{evaluation_id}` | Read a saved run by ID |

Example query:

```bash
curl -X POST http://localhost:8000/api/rag/query \
  -H "Content-Type: application/json" \
  -d '{"question":"What is the refund policy?","top_k":5,"similarity_threshold":0.25}'
```

The response includes `answer`, `retrieved_context`, `latency_ms`, and an `evaluation` object with the score dimensions and reasoning. If no retrieved passage meets the threshold, the API returns `404` instead of generating an answer without source context.

## Run the test suite

From the `backend/` directory after installing `requirements-dev.txt`:

```bash
../.venv/bin/python -m pytest tests -v
```

PowerShell:

```powershell
..\.venv\Scripts\python.exe -m pytest tests -v
```

The tests cover text chunking, document extraction and upload flow, API validation, RAG response handling, and vector search behavior. Live Gemini requests are mocked; trying a real answer still requires a valid API key and network access.

## Docker

The Docker image builds the Vite frontend and serves it with FastAPI from one container:

```bash
docker build -t rag-answer-eval .
docker run --rm -p 10000:10000 -e GEMINI_API_KEY=your_gemini_api_key rag-answer-eval
```

Open <http://localhost:10000>. To keep local data between container runs, mount a persistent directory and set `VECTOR_DB_PATH` and `SQLITE_PATH` to paths inside it.

## Deploy on Render

`render.yaml` defines a Docker web service, a health check at `/api/health`, and a persistent disk mounted at `/var/data`. Create a Blueprint from this repository in Render and provide `GEMINI_API_KEY` when prompted.

The Blueprint currently selects a Standard web service and a 2 GB persistent disk. Those are paid resources; check Render's current pricing before deploying. Persistent storage keeps the SQLite database, ChromaDB index, and embedding model cache across restarts. Automatic deploys are enabled for updates to the configured branch.

## Security and data notes

- This project has no login, signup, or authentication. The API and saved data belong to one shared workspace.
- Treat uploaded files as sensitive. Anyone who can reach the app can use its document and evaluation endpoints.
- Keep the Gemini API key in `.env` locally or in the deployment provider's secret settings. Never commit it.
- Uploaded file types are limited to PDF, TXT, and Markdown, with a configurable per-file size limit.
- PDF parsing extracts selectable text only. OCR is not included.
- Deleting a document removes it from the knowledge base. Existing saved evaluations retain the source passages used at the time of each run.

## License

No license file is currently included. Add a `LICENSE` file before redistributing this project under an open-source license.
