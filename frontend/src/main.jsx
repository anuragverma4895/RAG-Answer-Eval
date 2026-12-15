import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity, AlertCircle, ArrowRight, BarChart3, BookOpen, CheckCircle2,
  Clock3, Database, FileSearch, FileText, Gauge, Loader2,
  RefreshCw, Search, Send, ShieldCheck, SlidersHorizontal, Sparkles,
  Trash2, Upload, X
} from "lucide-react";
import "./styles.css";

const API = "/api";
const NAV_ITEMS = [
  { name: "Playground", label: "Ask questions", icon: Sparkles, description: "Ask questions about your files and see where each answer came from." },
  { name: "Knowledge Base", label: "My documents", icon: Database, description: "Add the files you want to ask questions about." },
  { name: "Evaluation Lab", label: "Quality report", icon: BarChart3, description: "See how answer quality has changed across your recent questions." },
  { name: "Runs", label: "Question history", icon: FileText, description: "Reopen earlier questions, answers, and their source passages." }
];
const EMPTY_STATS = {
  documents: 0, chunks: 0, evaluations: 0,
  average_score: 0, groundedness: 0, average_latency_ms: 0
};
const ACCEPTED_EXTENSIONS = [".pdf", ".txt", ".md", ".markdown"];

class QualityReportBoundary extends React.Component {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    console.error("Quality Report failed to render", error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return <section className="card quality-report-error" role="alert">
      <BarChart3 size={24} />
      <h2>Quality report could not be displayed</h2>
      <p>Your saved documents and answers are still available. Reload the report to try again.</p>
      <button className="button button-outline" type="button" onClick={() => window.location.reload()}>Reload page</button>
    </section>;
  }
}

function formatError(detail) {
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    return detail.map((item) => item?.msg || JSON.stringify(item)).join(" · ");
  }
  return "The request failed. Please try again.";
}

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(API + path, options);
  } catch {
    throw new Error("Cannot reach the backend. Check that the API is running and try Refresh.");
  }
  let data = {};
  try {
    data = await response.json();
  } catch {
    // Some gateway errors return HTML instead of JSON.
  }
  if (!response.ok) {
    throw new Error(formatError(data.detail) || "Request failed with status " + response.status + ".");
  }
  return data;
}

function formatBytes(value = 0) {
  if (value < 1024) return value + " B";
  if (value < 1048576) return Math.round(value / 1024) + " KB";
  return (value / 1048576).toFixed(1) + " MB";
}
function formatDate(value) {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleString();
}
function scoreLabel(score) {
  if (score >= 90) return "Excellent";
  if (score >= 75) return "Good";
  if (score >= 60) return "Needs review";
  return "Poor";
}
function extensionOf(name = "") {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

function App() {
  const [active, setActive] = useState("Playground");
  const [question, setQuestion] = useState("");
  const [topK, setTopK] = useState(5);
  const [threshold, setThreshold] = useState(0.25);
  const [docs, setDocs] = useState([]);
  const [runs, setRuns] = useState([]);
  const [stats, setStats] = useState(EMPTY_STATS);
  const [result, setResult] = useState(null);
  const [selectedRun, setSelectedRun] = useState(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [apiStatus, setApiStatus] = useState("Checking");

  const indexedDocs = useMemo(() => docs.filter((doc) => doc.status === "indexed"), [docs]);

  async function loadData() {
    const entries = await Promise.allSettled([
      api("/documents"),
      api("/evaluations"),
      api("/stats"),
      api("/health")
    ]);
    const labels = ["documents", "evaluations", "stats", "health"];
    const failures = [];
    entries.forEach((entry, index) => {
      if (entry.status === "rejected") {
        if (index !== 3) failures.push(labels[index] + ": " + entry.reason.message);
        if (index === 3) setApiStatus("Offline");
        return;
      }
      const value = entry.value;
      if (index === 0) setDocs(Array.isArray(value) ? value : []);
      if (index === 1) setRuns(Array.isArray(value) ? value : []);
      if (index === 2) setStats({ ...EMPTY_STATS, ...value });
      if (index === 3) setApiStatus(value?.status === "ok" ? "Connected" : "Unavailable");
    });
    if (failures.length) setError(failures.join(" "));
    else setError("");
    return failures.length === 0;
  }

  useEffect(() => {
    loadData();
  }, []);

  async function refresh() {
    setRefreshing(true);
    setNotice("");
    try {
      await loadData();
    } finally {
      setRefreshing(false);
    }
  }

  async function runPipeline(event) {
    event?.preventDefault();
    if (question.trim().length < 2) {
      setError("Enter a question with at least two characters.");
      return;
    }
    if (!indexedDocs.length) {
      setError("Upload and successfully index a document before running a question.");
      setActive("Knowledge Base");
      return;
    }
    setLoading(true);
    setError("");
    setNotice("");
    setResult(null);
    try {
      const output = await api("/rag/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: question.trim(),
          top_k: topK,
          similarity_threshold: threshold
        })
      });
      setResult(output);
      setActive("Playground");
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length || uploading) return;
    const invalid = files.filter((file) => !ACCEPTED_EXTENSIONS.includes(extensionOf(file.name)));
    if (invalid.length) {
      setError("Unsupported file type: " + invalid.map((file) => file.name).join(", ") + ". Use PDF, TXT, or Markdown.");
      return;
    }
    setUploading(true);
    setError("");
    setNotice("");
    let succeeded = 0;
    const failures = [];
    try {
      for (const file of files) {
        const formData = new FormData();
        formData.append("file", file);
        try {
          await api("/documents/upload", { method: "POST", body: formData });
          succeeded += 1;
        } catch (err) {
          failures.push(file.name + ": " + err.message);
        }
      }
      await loadData();
      setActive(succeeded && failures.length === 0 ? "Playground" : "Knowledge Base");
      if (succeeded) setNotice("Your " + (succeeded === 1 ? "document is" : "documents are") + " ready. Ask your first question below.");
      if (failures.length) setError(failures.join(" · "));
    } finally {
      setUploading(false);
    }
  }

  async function removeDocument(id) {
    const doc = docs.find((item) => item.id === id);
    if (!window.confirm("Delete " + (doc?.name || "this document") + " and remove its indexed chunks? This cannot be undone.")) return;
    setError("");
    setNotice("");
    try {
      await api("/documents/" + encodeURIComponent(id), { method: "DELETE" });
      if (result?.retrieved_context?.some((chunk) => chunk.document_id === id)) setResult(null);
      setNotice("Document deleted and its indexed chunks removed.");
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  }

  const activePage = NAV_ITEMS.find((item) => item.name === active) || NAV_ITEMS[0];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setActive("Playground"); }}>
          <span className="brand-mark">R</span>
          <span className="brand-copy"><strong>RAG Answer Eval</strong><small>Retrieval quality workspace</small></span>
        </a>
        <div className="nav-label">WORKSPACE</div>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {NAV_ITEMS.map(({ name, label, icon: Icon }) => (
            <button key={name} type="button" onClick={() => { setActive(name); setError(""); setNotice(""); }}
              className={"nav-item" + (active === name ? " active" : "")} aria-current={active === name ? "page" : undefined}>
              <Icon size={18} strokeWidth={1.8} /><span>{label}</span>
              {name === "Runs" && runs.length > 0 && <span className="nav-count">{runs.length}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="backend-status">
            <span className={"status-dot " + (apiStatus === "Connected" ? "online" : apiStatus === "Checking" ? "checking" : "offline")} />
            <span><strong>Backend API</strong><small>{apiStatus === "Connected" ? "Connected and responding" : apiStatus === "Checking" ? "Checking connection…" : "Connection unavailable"}</small></span>
            <span className="status-text">{apiStatus}</span>
          </div>
          <div className="sidebar-note"><ShieldCheck size={16} /><span>Answers are grounded in indexed source documents.</span></div>
        </div>
      </aside>

      <main className="main-content">
        <header className="page-header">
          <div className="page-heading">
            <div className="eyebrow">YOUR DOCUMENT QUESTION WORKSPACE</div>
            <h1>{activePage.label}</h1>
            <p>{activePage.description}</p>
          </div>
          <button className="button button-outline" type="button" onClick={refresh} disabled={refreshing}>
            {refreshing ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}
            {refreshing ? "Refreshing…" : "Refresh data"}
          </button>
        </header>

        {error && <div className="alert alert-error" role="alert"><AlertCircle size={17} /><span>{error}</span><button type="button" aria-label="Dismiss error" onClick={() => setError("")}><X size={15} /></button></div>}
        {notice && <div className="alert alert-success" role="status"><CheckCircle2 size={17} /><span>{notice}</span><button type="button" aria-label="Dismiss notice" onClick={() => setNotice("")}><X size={15} /></button></div>}

        {active === "Evaluation Lab" && <section className="stats-grid" aria-label="Workspace statistics">
          <StatCard icon={Database} label="Ready documents" value={stats.documents} helper={stats.chunks + " searchable passages"} />
          <StatCard icon={Gauge} label="Average answer score" value={stats.evaluations ? stats.average_score + "/100" : "—"} helper={stats.evaluations + " saved answers"} />
          <StatCard icon={ShieldCheck} label="Source support" value={stats.evaluations ? stats.groundedness + "%" : "—"} helper="How well answers match their sources" />
          <StatCard icon={Activity} label="Average time" value={stats.evaluations ? (stats.average_latency_ms / 1000).toFixed(2) + "s" : "—"} helper="Search, answer, and quality check" />
        </section>}

        {active === "Playground" && (
          <>
            <WorkflowGuide current={result ? 3 : indexedDocs.length ? 2 : 1} />
            {!indexedDocs.length ? <section className="card start-card">
              <span className="start-icon"><FileText size={24} /></span>
              <div className="start-copy">
                <span className="section-kicker">STEP 1 OF 3</span>
                <h2>Start by adding a document</h2>
                <p>Choose a PDF, text file, or Markdown file. The app will read it so you can ask questions about what it says.</p>
                {docs.some((doc) => doc.status === "failed") && <p className="start-note">A file could not be indexed. Check its status under My documents.</p>}
                <button className="button button-primary" type="button" onClick={() => setActive("Knowledge Base")}>
                  <Upload size={17} /> Add a document <ArrowRight size={16} />
                </button>
              </div>
            </section> : <div className={"playground-layout" + (result ? "" : " question-only")}>
              <section className="card question-card">
                <div className="section-heading">
                  <div><span className="section-kicker">STEP 2 OF 3</span><h2>Type your question</h2><p>Ask about your {indexedDocs.length === 1 ? "document" : indexedDocs.length + " documents"}. We will use its text to answer.</p></div>
                  <span className="tag"><Database size={13} /> {indexedDocs.length} ready</span>
                </div>
                <form onSubmit={runPipeline}>
                  <label htmlFor="question" className="field-label">Type your question here</label>
                  <textarea id="question" value={question} onChange={(event) => setQuestion(event.target.value)}
                    placeholder="Type a question about your document…" maxLength={2000} />
                  <div className="field-meta"><span>{question.length}/2000 characters</span><button type="button" className="text-button" onClick={() => setActive("Knowledge Base")}>Manage documents</button></div>
                  <details className="advanced-settings">
                    <summary><SlidersHorizontal size={15} /> Search settings <span>Optional</span></summary>
                    <div className="query-settings">
                      <div className="setting-control">
                        <label htmlFor="top-k">Number of passages to search</label>
                        <select id="top-k" value={topK} onChange={(event) => setTopK(Number(event.target.value))}>
                          {[1, 3, 5, 7, 10].map((value) => <option key={value} value={value}>{value} passages</option>)}
                        </select>
                      </div>
                      <div className="setting-control threshold-control">
                        <label htmlFor="threshold">How closely a passage must match <strong>{threshold.toFixed(2)}</strong></label>
                        <input id="threshold" type="range" min="0" max="1" step="0.05" value={threshold} onChange={(event) => setThreshold(Number(event.target.value))} />
                        <span className="setting-hint">A lower setting finds more possible matches. You can leave this as it is.</span>
                      </div>
                    </div>
                  </details>
                  <div className="form-actions">
                    <span className="hint-text"><BookOpen size={15} /> Answers use your indexed documents.</span>
                    <button className="button button-primary" type="submit" disabled={loading || question.trim().length < 2}>
                      {loading ? <><Loader2 size={16} className="spin" /> Finding an answer…</> : <><Send size={16} /> Ask question <ArrowRight size={15} /></>}
                    </button>
                  </div>
                  <p className="form-explainer">We search your files, write an answer, then show the source passages and a quality check.</p>
                </form>
                {result && <AnswerResult result={result} />}
              </section>
              {result && <EvaluationPanel result={result} />}
            </div>}
          </>
        )}

        {active === "Knowledge Base" && <KnowledgeBase docs={docs} onUpload={uploadFiles} uploading={uploading} onDelete={removeDocument} />}
        {active === "Evaluation Lab" && <QualityReportBoundary><EvaluationLab runs={runs} stats={stats} /></QualityReportBoundary>}
        {active === "Runs" && <RunsPage runs={runs} selectedRun={selectedRun} onSelect={setSelectedRun} />}
        <footer className="page-footer"><span>RAG Answer Eval</span><span>Quality scores are AI-generated signals; always review the source context.</span></footer>
      </main>
      {uploading && <div className="busy-banner"><Loader2 size={16} className="spin" /> Reading your files… this may take a moment.</div>}
    </div>
  );
}

function WorkflowGuide({ current }) {
  const steps = [
    [FileText, "Add a document", "PDF, TXT, or Markdown"],
    [Search, "Type your question", "Write it in the box below"],
    [CheckCircle2, current > 2 ? "Review your answer" : "Get your answer", current > 2 ? "Check its sources and score" : "Click “Ask question” to continue"]
  ];
  return <section className="workflow-guide" aria-label="How to use this app">
    {steps.map(([Icon, title, description], index) => {
      const number = index + 1;
      const complete = number < current;
      return <div className={"workflow-step" + (number === current ? " is-current" : "") + (complete ? " is-complete" : "")} key={title}>
        <span className="workflow-number">{complete ? <CheckCircle2 size={19} /> : number}</span>
        <span className="workflow-copy"><strong>{title}</strong><small>{description}</small></span>
      </div>;
    })}
  </section>;
}

function AnswerResult({ result }) {
  const evaluation = result.evaluation || {};
  return <div className="answer-results">
    <div className="result-topline"><div><span className="section-kicker">STEP 3 OF 3</span><h3>Your answer</h3></div><span className="score-pill"><CheckCircle2 size={15} /> {evaluation.overall_score ?? "—"}/100</span></div>
    <div className="pipeline-steps">
      {["Question received", "Sources found", "Answer written", "Quality checked"].map((step, index) => <React.Fragment key={step}><span><CheckCircle2 size={13} />{step}</span>{index < 3 && <i>›</i>}</React.Fragment>)}
    </div>
    <div className="answer-box">{result.answer}</div>
    <div className="answer-meta"><span><Clock3 size={14} /> {result.latency_ms} ms total latency</span><span>{result.model}</span><span>Run #{result.evaluation_id}</span></div>
    <div className="source-section">
      <div className="subheading"><div><FileSearch size={17} /><h3>Text used to answer</h3></div><span>{(result.retrieved_context || []).length} passage(s)</span></div>
      {(result.retrieved_context || []).map((chunk) => <SourceCard key={chunk.id} source={chunk} />)}
      {!result.retrieved_context?.length && <p className="muted-text">No source context was returned.</p>}
    </div>
  </div>;
}

function EvaluationPanel({ result }) {
  const evaluation = result?.evaluation;
  const metrics = [
    ["Answers your question", evaluation?.answer_relevance, "Does the answer address what you asked?"],
    ["Supported by your files", evaluation?.faithfulness, "Are its claims backed by the source text?"],
    ["Found useful passages", evaluation?.context_precision, "Did the search find the right parts of your files?"],
    ["Includes key details", evaluation?.completeness, "Does it cover the important information?" ]
  ];
  return <section className="card evaluation-panel">
    <div className="section-heading"><div><span className="section-kicker">ANSWER QUALITY</span><h2>How good is this answer?</h2><p>A quick check of how useful and well-supported it is.</p></div><BarChart3 size={21} className="heading-icon" /></div>
    {!evaluation ? <EmptyState icon={BarChart3} title="Your quality check will appear here" detail="After you ask a question, see how well the answer matches your question and the source passages." /> :
      <>
        <div className="score-summary"><div className="score-circle" style={{ "--score": Math.max(0, Math.min(100, Number(evaluation.overall_score) || 0)) + "%" }}><div><strong>{evaluation.overall_score}</strong><span>out of 100</span></div></div><div className="score-caption"><strong>{evaluation.verdict || scoreLabel(evaluation.overall_score)}</strong><span>Overall answer quality</span></div></div>
        <div className="metric-bars">{metrics.map(([name, value, description]) => <MetricBar key={name} label={name} value={value} description={description} />)}</div>
        <div className="reasoning-box"><ShieldCheck size={17} /><div><strong>Why it received this score</strong><p>{evaluation.reasoning || "No explanation was returned."}</p></div></div>
        {!!evaluation.issues?.length && <div className="issues-box"><div><AlertCircle size={16} /><strong>Potential issues</strong></div><ul>{evaluation.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul></div>}
        <p className="evaluation-disclaimer">These are model-generated assessments, not guaranteed ground truth.</p>
      </>}
  </section>;
}

function MetricBar({ label, value, description }) {
  const score = Number.isFinite(Number(value)) ? Math.max(0, Math.min(100, Number(value))) : 0;
  return <div className="metric-row"><div className="metric-copy"><div><span>{label}</span><strong>{value == null ? "—" : score + "%"}</strong></div>{description && <small>{description}</small>}</div><div className="metric-track"><span style={{ width: score + "%" }} /></div></div>;
}

function SourceCard({ source }) {
  return <article className="source-card">
    <div className="source-header"><strong><FileText size={15} />{source.document_name || "Source document"}</strong><span>{Math.round((Number(source.similarity) || 0) * 100)}% match</span></div>
    <div className="source-subheader"><span>Chunk {(Number(source.chunk_index) || 0) + 1}</span><span>{source.page_number ? "Page " + source.page_number : "Page not available"}</span></div>
    <p>{source.text || "Source text was not saved for this older run."}</p>
  </article>;
}

function EmptyState({ icon: Icon, title, detail }) {
  return <div className="empty-state"><span className="empty-icon"><Icon size={22} /></span><strong>{title}</strong><p>{detail}</p></div>;
}

function KnowledgeBase({ docs, onUpload, uploading, onDelete }) {
  const [dragging, setDragging] = useState(false);
  const [filter, setFilter] = useState("all");
  const indexedCount = docs.filter((doc) => doc.status === "indexed").length;
  const visibleDocs = docs.filter((doc) => filter === "all" || doc.status === filter);
  return <section className="card knowledge-card">
    <div className="section-heading">
      <div><span className="section-kicker">STEP 1 OF 3 · ADD YOUR FILES</span><h2>My documents</h2><p>Choose the files you want to ask questions about. When they are ready, we will take you to the question screen.</p></div>
      <label className={"button button-primary upload-button" + (uploading ? " is-disabled" : "")}><Upload size={16} />{uploading ? "Preparing files…" : "Browse files"}<input type="file" accept=".pdf,.txt,.md,.markdown" multiple disabled={uploading} onChange={(event) => { onUpload(event.target.files); event.target.value = ""; }} /></label>
    </div>
    <div className={"upload-dropzone" + (dragging ? " drag-active" : "") + (uploading ? " drop-disabled" : "")}
      onDragOver={(event) => { event.preventDefault(); if (!uploading) setDragging(true); }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
      onDrop={(event) => { event.preventDefault(); setDragging(false); if (!uploading) onUpload(event.dataTransfer.files); }}>
      <span className="upload-icon"><Upload size={22} /></span><strong>Drag files here, or use “Browse files”</strong>
      <p>PDF, TXT, or Markdown · You can choose more than one file</p>
      <span className="drop-note">We will prepare your files so the app can search their contents.</span>
    </div>
    <div className="list-toolbar"><div><h3>Added files <span>{docs.length}</span></h3><p>{indexedCount} ready to answer questions · {docs.length - indexedCount} still processing or needs attention</p></div>
      <label className="filter-label">Show <select value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All documents</option><option value="indexed">Indexed</option><option value="failed">Failed</option><option value="processing">Processing</option></select></label>
    </div>
    <div className="document-list">
      {visibleDocs.length ? visibleDocs.map((doc) => <article className="document-row" key={doc.id}>
        <span className="document-icon"><FileText size={19} /></span><div className="document-info"><strong title={doc.name}>{doc.name}</strong><small>{String(doc.file_type || "").toUpperCase()} · {formatBytes(doc.size_bytes)} · Added {formatDate(doc.created_at)}</small></div>
        <div className="document-chunks"><strong>{doc.chunks || 0}</strong><small>passages</small></div>
        <span className={"status-badge status-" + (doc.status || "unknown")}>{doc.status || "unknown"}</span>
        <button type="button" className="icon-button danger-button" title={"Delete " + doc.name} aria-label={"Delete " + doc.name} onClick={() => onDelete(doc.id)}><Trash2 size={16} /></button>
      </article>) : <EmptyState icon={Database} title={filter === "all" ? "No documents yet" : "No matching documents"} detail={filter === "all" ? "Choose a file or drop one above. Your source text stays in your own workspace." : "Change the filter to see other document statuses."} />}
    </div>
    <div className="knowledge-footnote"><ShieldCheck size={15} /><span>Scanned image-only PDFs need OCR before their text can be indexed. Unsupported files and empty documents are rejected with an error.</span></div>
  </section>;
}

function EvaluationLab({ runs, stats }) {
  const savedRuns = Array.isArray(runs) ? runs.filter((run) => run && typeof run === "object") : [];
  const summary = stats && typeof stats === "object" ? { ...EMPTY_STATS, ...stats } : EMPTY_STATS;
  const metrics = [
    { label: "Overall quality", key: "overall_score", icon: Gauge, description: "Combined score for each answer." },
    { label: "Question match", key: "answer_relevance", icon: Search, description: "Did the answer address the question?" },
    { label: "Source support", key: "faithfulness", icon: ShieldCheck, description: "Are claims backed by the files?" },
    { label: "Search quality", key: "context_precision", icon: FileSearch, description: "Were useful passages found?" },
    { label: "Key details", key: "completeness", icon: CheckCircle2, description: "Did the answer include important details?" }
  ];
  const average = (key) => savedRuns.length ? Math.round(savedRuns.reduce((sum, run) => sum + (Number(run[key]) || 0), 0) / savedRuns.length) : 0;
  const avgLatency = savedRuns.length ? Math.round(savedRuns.reduce((sum, run) => sum + (Number(run.latency_ms) || 0), 0) / savedRuns.length) : 0;
  return <div className="lab-layout">
    <section className="card">
      <div className="section-heading"><div><span className="section-kicker">AGGREGATED SCORES</span><h2>Answer quality metrics</h2><p>Calculated from the latest {savedRuns.length} saved evaluation runs.</p></div><span className="tag">{savedRuns.length} saved runs</span></div>
      {!savedRuns.length ? <EmptyState icon={BarChart3} title="No evaluation data yet" detail="Ask a question from the Ask Questions page. Your score report will appear here." /> :
        <div className="lab-metrics">{metrics.map(({ label, key, icon: Icon, description }) => <article className="lab-metric-card" key={key}><div className="lab-metric-title"><span className="small-icon"><Icon size={16} /></span><span>{label}</span></div><p className="lab-metric-description">{description}</p><div className="lab-metric-value">{average(key)}<small>/100</small></div><MetricBar label="Average score" value={average(key)} /></article>)}</div>}
    </section>
    <section className="card">
      <div className="section-heading"><div><span className="section-kicker">RUN HEALTH</span><h2>Evaluation activity</h2><p>Operational indicators from saved pipeline executions.</p></div><Activity size={21} className="heading-icon" /></div>
      <div className="activity-grid"><div className="activity-stat"><span>Total saved evaluations</span><strong>{summary.evaluations}</strong><small>Recent runs are listed below</small></div><div className="activity-stat"><span>Average full-pipeline latency</span><strong>{savedRuns.length ? (avgLatency / 1000).toFixed(2) + "s" : "—"}</strong><small>Includes retrieval, generation, and scoring</small></div></div>
      {!savedRuns.length ? <EmptyState icon={Clock3} title="No activity to chart" detail="Your question history and response time will appear after your first answered question." /> :
        <div className="recent-outcomes"><div className="subheading"><div><Clock3 size={17} /><h3>Recent outcomes</h3></div><span>Latest {Math.min(savedRuns.length, 5)}</span></div>
          {savedRuns.slice(0, 5).map((run) => <div className="outcome-row" key={run.id}><div><strong>{run.question}</strong><small>{formatDate(run.created_at)} · {run.model}</small></div><div className="outcome-score"><strong>{run.overall_score}/100</strong><span>{run.verdict || scoreLabel(run.overall_score)}</span></div></div>)}
        </div>}
    </section>
  </div>;
}

function RunsPage({ runs, selectedRun, onSelect }) {
  return <section className="card runs-card">
    <div className="section-heading"><div><span className="section-kicker">SAVED HISTORY</span><h2>Question history</h2><p>Open an earlier question to see its answer, quality score, and the text used to answer it.</p></div><span className="tag">{runs.length} latest questions</span></div>
    {!runs.length ? <EmptyState icon={FileText} title="No runs saved yet" detail="Ask a question in Playground. Completed evaluations are saved here automatically." /> :
      <div className="run-list">{runs.map((run) => {
        const opened = selectedRun?.id === run.id;
        const sources = Array.isArray(run.retrieved_documents) ? run.retrieved_documents : [];
        return <article className={"run-card" + (opened ? " run-open" : "")} key={run.id}>
          <button type="button" className="run-summary" aria-expanded={opened} onClick={() => onSelect(opened ? null : run)}>
            <span className="run-number">#{run.id}</span><span className="run-question"><strong>{run.question}</strong><small><Clock3 size={13} />{formatDate(run.created_at)} <span>·</span> {run.model}</small></span>
            <span className="run-score"><strong>{run.overall_score}/100</strong><small>{run.verdict || scoreLabel(run.overall_score)}</small></span>
            <span className="run-toggle">{opened ? <X size={17} /> : <ArrowRight size={17} />}</span>
          </button>
          {opened && <div className="run-detail">
            <div className="run-detail-answer"><h3>Generated answer</h3><p>{run.answer || "No answer was saved for this run."}</p></div>
            <div className="run-detail-metrics">{[
              ["Question match", run.answer_relevance], ["Source support", run.faithfulness],
              ["Search quality", run.context_precision], ["Key details", run.completeness]
            ].map(([name, value]) => <div key={name}><small>{name}</small><strong>{value}%</strong><span className="metric-track"><span style={{ width: Math.max(0, Math.min(100, Number(value) || 0)) + "%" }} /></span></div>)}</div>
            <div className="reasoning-box"><ShieldCheck size={17} /><div><strong>Why it received this score</strong><p>{run.reasoning || "No reasoning was saved."}</p></div></div>
            {!!run.issues?.length && <div className="issues-box"><div><AlertCircle size={16} /><strong>Potential issues</strong></div><ul>{run.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul></div>}
      <div className="source-section"><div className="subheading"><div><FileSearch size={17} /><h3>Text used to answer</h3></div><span>{sources.length} passage(s)</span></div>
              {sources.length ? sources.map((source, index) => <SourceCard key={source.id || (String(run.id) + "-" + index)} source={source} />) : <p className="muted-text">No retrieved source details were saved for this run.</p>}
            </div>
            <div className="run-detail-footer"><span><Clock3 size={14} /> {run.latency_ms} ms</span><span>Model: {run.model}</span><span>Created {formatDate(run.created_at)}</span></div>
          </div>}
        </article>;
      })}</div>}
  </section>;
}

createRoot(document.getElementById("root")).render(<App />);
