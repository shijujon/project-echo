import React, { useEffect, useRef, useState } from "react";
import NeuralBrain3D from "./components/NeuralBrain3D";
import "./neural-brain.css";
import {
  Activity, ArrowUpRight, BrainCircuit, CheckCircle2, FileText,
  Files, FolderOpen, Gauge, MessageSquare, Plus, Search, Send,
  Sparkles, UploadCloud, X, Zap, Network, GitCompareArrows,
  AlertTriangle, Clock3, RefreshCw, ShieldCheck, CalendarDays,
  History, RotateCcw, Trash2, ChevronDown
} from "lucide-react";

const API = "http://127.0.0.1:8000";


function KnowledgeGraphView({ graph, onSelect, selected }) {
  const [searchTerm, setSearchTerm] = useState("");
  const [zoom, setZoom] = useState(100);
  const width = 1040;
  const height = 650;
  const docs = graph.nodes.filter(n => n.type === "document");
  const concepts = graph.nodes.filter(n => n.type === "concept");
  const positions = {};

  // Documents sit around the outside; concepts occupy a larger inner ring.
  docs.forEach((node, i) => {
    const angle = (Math.PI * 2 * i / Math.max(docs.length, 1)) - Math.PI / 2;
    positions[node.id] = {
      x: width / 2 + Math.cos(angle) * 405,
      y: height / 2 + Math.sin(angle) * 245
    };
  });
  concepts.forEach((node, i) => {
    const angle = (Math.PI * 2 * i / Math.max(concepts.length, 1)) - Math.PI / 2;
    positions[node.id] = {
      x: width / 2 + Math.cos(angle) * 205,
      y: height / 2 + Math.sin(angle) * 175
    };
  });

  const query = searchTerm.trim().toLowerCase();
  const matchingIds = new Set(
    graph.nodes.filter(n => !query || n.label.toLowerCase().includes(query) ||
      (n.filename || "").toLowerCase().includes(query)).map(n => n.id)
  );
  const selectedEdges = selected
    ? graph.edges.filter(e => selected.type === "document"
        ? e.source === selected.id : e.target === selected.id)
    : [];
  const relatedIds = new Set(selectedEdges.flatMap(e => [e.source, e.target]));
  const isHighlighted = id => !query && !selected ? true :
    (query ? matchingIds.has(id) : relatedIds.has(id));
  const relatedDocuments = selected?.type === "document"
    ? graph.edges.filter(e => e.source === selected.id)
    : selected?.type === "concept"
      ? graph.edges.filter(e => e.target === selected.id)
      : [];

  return <div className="kg-explorer">
    <div className="kg-toolbar">
      <div className="kg-search">
        <Search size={16}/>
        <input value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
          placeholder="Search a concept or document..." aria-label="Search graph"/>
        {searchTerm && <button onClick={() => setSearchTerm("")} aria-label="Clear search"><X size={14}/></button>}
      </div>
      <label className="kg-zoom">
        <span>Zoom</span>
        <input type="range" min="70" max="150" step="5" value={zoom}
          onChange={e => setZoom(Number(e.target.value))}/>
        <strong>{zoom}%</strong>
        <button onClick={() => setZoom(100)}>Reset</button>
      </label>
    </div>
    {query && <div className="kg-search-status">
      {matchingIds.size} matching node(s) · Non-matching nodes are dimmed
    </div>}
    <div className="graph-canvas-wrap kg-canvas-wrap">
      <svg className="graph-canvas kg-canvas" viewBox={`0 0 ${width} ${height}`}
        role="img" aria-label="Interactive document and concept relationship graph">
        <g transform={`translate(${width / 2} ${height / 2}) scale(${zoom / 100}) translate(${-width / 2} ${-height / 2})`}>
          {graph.edges.map((edge, i) => {
            const a = positions[edge.source], b = positions[edge.target];
            if (!a || !b) return null;
            const visible = !query || (matchingIds.has(edge.source) && matchingIds.has(edge.target));
            const active = !selected || relatedIds.has(edge.source) && relatedIds.has(edge.target);
            return <line key={`edge-${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
              className={`graph-edge ${visible && active ? "edge-active" : "edge-muted"}`}
              strokeWidth={Math.min(1 + edge.weight * 0.18, 2.8)}/>;
          })}
          {graph.nodes.map(node => {
            const p = positions[node.id];
            const isDoc = node.type === "document";
            const active = selected?.id === node.id;
            const highlighted = isHighlighted(node.id);
            const label = node.label.length > (isDoc ? 27 : 21)
              ? `${node.label.slice(0, isDoc ? 26 : 20)}…` : node.label;
            return <g key={node.id}
              className={`graph-node ${isDoc ? "document-node" : "concept-node"} ${active ? "selected" : ""} ${highlighted ? "node-highlighted" : "node-dimmed"}`}
              transform={`translate(${p.x},${p.y})`}
              onClick={() => onSelect(node)} role="button" tabIndex="0"
              onKeyDown={e => { if (e.key === "Enter" || e.key === " ") onSelect(node); }}>
              <circle r={isDoc ? 34 : 25}/>
              <text y={isDoc ? 53 : 42} textAnchor="middle">{label}</text>
            </g>;
          })}
        </g>
      </svg>
    </div>
    <div className="kg-bottom-grid">
      <div className="kg-instructions">
        <strong>Explore the graph</strong>
        <p>Select a blue document node to highlight its concepts, or select a purple concept node to see the documents containing it. Search and zoom to explore larger collections.</p>
        <div className="graph-legend">
          <span><i className="legend-doc"/> Document</span>
          <span><i className="legend-concept"/> Extracted concept</span>
        </div>
      </div>
      <div className="kg-evidence">
        <div className="eyebrow">CONNECTION EVIDENCE</div>
        {selected ? <>
          <strong className="kg-selected-title">{selected.filename || selected.label}</strong>
          <p className="kg-evidence-summary">
            {selected.type === "document"
              ? `Connected concepts found in this document: ${relatedDocuments.length}.`
              : `This concept is linked to ${relatedDocuments.length} document(s).`}
          </p>
          {relatedDocuments.length ? <ul>
            {relatedDocuments.map((edge, i) => <li key={`${edge.filename}-${i}`}>
              <span>{edge.filename}</span>
              <small>Text section {edge.section} · keyword occurrences: {edge.weight}</small>
            </li>)}
          </ul> : <p>No connected evidence is available for this node.</p>}
        </> : <p>Select any node to see its supporting document connections and section references.</p>}
      </div>
    </div>
    <p className="kg-method-note">Prototype graph · links are based on repeated keywords in stored text, not verified semantic or causal relationships.</p>
  </div>;
}

export default function App() {
  const [documents, setDocuments] = useState([]);
  const [activeView, setActiveView] = useState("overview");
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("echo-chat-history-v1") || "null");
      return Array.isArray(saved) && saved.length ? saved : [
        { role: "assistant", text: "Hello! I'm Echo, your organizational memory assistant. Upload a PDF or TXT document, then ask me about its contents." }
      ];
    } catch {
      return [{ role: "assistant", text: "Hello! I'm Echo, your organizational memory assistant. Upload a PDF or TXT document, then ask me about its contents." }];
    }
  });
  const [expandedSources, setExpandedSources] = useState({});
  const [uploading, setUploading] = useState(false);
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState("");
  const [graph, setGraph] = useState({ nodes: [], edges: [], stats: { documents: 0, concepts: 0, connections: 0 } });
  const [graphLoading, setGraphLoading] = useState(false);
  const [graphOpen, setGraphOpen] = useState(false);
  const [selectedGraphNode, setSelectedGraphNode] = useState(null);
  const [decisionData, setDecisionData] = useState({ decisions: [], summary: "", method: "" });
  const [decisionLoading, setDecisionLoading] = useState(false);
  const [decisionsOpen, setDecisionsOpen] = useState(false);
  const [memoryEvolutionData, setMemoryEvolutionData] = useState({
    findings: [], summary: "", method: "", documents_compared: 0
  });
  const [memoryEvolutionLoading, setMemoryEvolutionLoading] = useState(false);
  const [memoryEvolutionOpen, setMemoryEvolutionOpen] = useState(false);
  const [timelineData, setTimelineData] = useState({
    events: [], summary: "", method: "", documents_compared: 0
  });
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [overviewData, setOverviewData] = useState({
    concepts: 0, decisions: 0, findings: 0, events: 0,
    refreshedAt: "", errors: [], loaded: false
  });
  const [overviewLoading, setOverviewLoading] = useState(false);

  const fileRef = useRef(null);
  const chatEndRef = useRef(null);

  async function loadDocuments() {
    try {
      const response = await fetch(`${API}/api/documents`);
      if (response.ok) setDocuments(await response.json());
    } catch {
      setNotice("Backend not connected. Start the FastAPI server first.");
    }
  }

  async function loadOrganizationalIntelligence() {
    setOverviewLoading(true);
    const requests = [
      ["knowledge graph", "/api/knowledge-graph"],
      ["decision intelligence", "/api/decisions"],
      ["memory evolution", "/api/memory-evolution"],
      ["decision timeline", "/api/decision-timeline"]
    ];
    const results = await Promise.allSettled(requests.map(async ([name, path]) => {
      const response = await fetch(`${API}${path}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || `${name} request failed`);
      return { name, data };
    }));
    const next = {
      concepts: 0, decisions: 0, findings: 0, events: 0,
      refreshedAt: new Date().toLocaleString(),
      errors: [], loaded: true
    };
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        next.errors.push(`${requests[index][0]}: ${result.reason?.message || "request failed"}`);
        return;
      }
      const { name, data } = result.value;
      if (name === "knowledge graph") next.concepts = data.stats?.concepts ?? data.nodes?.filter(n => n.type === "concept").length ?? 0;
      if (name === "decision intelligence") next.decisions = data.decisions?.length ?? 0;
      if (name === "memory evolution") next.findings = data.findings?.length ?? 0;
      if (name === "decision timeline") next.events = data.events?.length ?? 0;
    });
    setOverviewData(next);
    setOverviewLoading(false);
  }

  useEffect(() => { loadDocuments(); }, []);
  useEffect(() => {
    try { localStorage.setItem("echo-chat-history-v1", JSON.stringify(messages.slice(-100))); }
    catch (error) { console.warn("Echo could not save this conversation in browser storage.", error); }
  }, [messages]);
  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, asking]);

  function clearConversation() {
    const welcome = { role: "assistant", text: "Hello! I'm Echo, your organizational memory assistant. Upload a PDF or TXT document, then ask me about its contents." };
    setMessages([welcome]);
    setExpandedSources({});
    setQuestion("");
  }

  function toggleSource(messageIndex, sourceIndex) {
    const key = `${messageIndex}-${sourceIndex}`;
    setExpandedSources(previous => ({ ...previous, [key]: !previous[key] }));
  }

  async function handleUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setNotice("");
    const body = new FormData();
    body.append("file", file);
    try {
      const response = await fetch(`${API}/api/upload`, { method: "POST", body });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Upload failed");
      setNotice(`${data.filename} added to Echo memory · ${data.chunks_created} knowledge sections`);
      await loadDocuments();
    } catch (error) {
      setNotice(error.message);
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  }

  async function ask(questionText = question) {
    const q = questionText.trim();
    if (!q || asking) return;
    setMessages(prev => [...prev, { role: "user", text: q }]);
    setQuestion("");
    setAsking(true);
    try {
      const response = await fetch(`${API}/api/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Could not get an answer");
      setMessages(prev => [...prev, {
        role: "assistant", text: data.answer, sources: data.sources, mode: data.mode
      }]);
    } catch (error) {
      setMessages(prev => [...prev, { role: "assistant", text: `Connection error: ${error.message}` }]);
    } finally {
      setAsking(false);
    }
  }

  async function discover(questionText = question) {
    const q = questionText.trim();
    if (!q || asking) {
      setNotice("Describe a current problem or topic in the question box first.");
      return;
    }
    setMessages(prev => [...prev, { role: "user", text: `Discover forgotten knowledge: ${q}` }]);
    setQuestion("");
    setAsking(true);
    try {
      const response = await fetch(`${API}/api/discover`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Discovery failed");
      setMessages(prev => [...prev, {
        role: "assistant",
        text: data.answer,
        sources: data.sources || [],
        discoveries: data.discoveries || [],
        discoveryScope: data.scope,
        mode: data.mode
      }]);
    } catch (error) {
      setMessages(prev => [...prev, {
        role: "assistant",
        text: `Discovery error: ${error.message}`
      }]);
    } finally {
      setAsking(false);
    }
  }

  async function loadDecisions() {
    setActiveView("decisions");
    setGraphOpen(false); setMemoryEvolutionOpen(false); setTimelineOpen(false);
    setDecisionLoading(true);
    setDecisionsOpen(true);
    try {
      const response = await fetch(`${API}/api/decisions`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Decision analysis failed");
      setDecisionData(data);
    } catch (error) {
      setNotice(`Decision Intelligence error: ${error.message}`);
    } finally {
      setDecisionLoading(false);
    }
  }

  async function loadMemoryEvolution() {
    setActiveView("evolution");
    setGraphOpen(false); setDecisionsOpen(false); setTimelineOpen(false);
    setMemoryEvolutionLoading(true);
    setMemoryEvolutionOpen(true);
    try {
      const response = await fetch(`${API}/api/memory-evolution`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Memory Evolution analysis failed");
      setMemoryEvolutionData(data);
    } catch (error) {
      setMemoryEvolutionData({
        findings: [],
        summary: `Could not load Memory Evolution: ${error.message}. Confirm that the updated backend is installed and running.`,
        method: "connection error",
        documents_compared: 0
      });
    } finally {
      setMemoryEvolutionLoading(false);
    }
  }

  async function loadDecisionTimeline() {
    setActiveView("timeline");
    setGraphOpen(false); setDecisionsOpen(false); setMemoryEvolutionOpen(false);
    setTimelineLoading(true);
    setTimelineOpen(true);
    try {
      const response = await fetch(`${API}/api/decision-timeline`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Decision Timeline analysis failed");
      setTimelineData(data);
    } catch (error) {
      setTimelineData({
        events: [],
        summary: `Could not load Decision Timeline: ${error.message}. Confirm that the updated backend is installed and running.`,
        method: "connection error",
        documents_compared: 0
      });
    } finally {
      setTimelineLoading(false);
    }
  }

  async function loadKnowledgeGraph() {
    setActiveView("graph");
    setDecisionsOpen(false); setMemoryEvolutionOpen(false); setTimelineOpen(false);
    setGraphLoading(true);
    setGraphOpen(true);
    setSelectedGraphNode(null);
    try {
      const response = await fetch(`${API}/api/knowledge-graph`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Could not build graph");
      setGraph(data);
    } catch (error) {
      setNotice(`Knowledge graph error: ${error.message}`);
    } finally {
      setGraphLoading(false);
    }
  }

  const suggestions = [
    "What are the main decisions in these documents?",
    "Find a problem and its previously documented solution.",
    "Summarize the important project information."
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><BrainCircuit size={23}/></div>
          <div><strong>echo<span>.</span></strong><small>ORGANIZATIONAL MEMORY</small></div>
        </div>
        <div className="workspace-label">WORKSPACE</div>
        <button className={`nav-item ${activeView === "overview" ? "active" : ""}`} onClick={() => { setActiveView("overview"); setGraphOpen(false); setDecisionsOpen(false); setMemoryEvolutionOpen(false); setTimelineOpen(false); }}><Gauge size={18}/> Overview</button>
        <button className={`nav-item ${activeView === "library" ? "active" : ""}`} onClick={() => setActiveView("library")}><Files size={18}/> Knowledge library</button>
        <button className={`nav-item ${activeView === "chat" ? "active" : ""}`} onClick={() => setActiveView("chat")}><MessageSquare size={18}/> Ask Echo</button>
        <button className={`nav-item ${activeView === "graph" ? "active" : ""}`} onClick={loadKnowledgeGraph}><Network size={18}/> Knowledge graph</button>
        <button className={`nav-item ${activeView === "decisions" ? "active" : ""}`} onClick={loadDecisions}><BrainCircuit size={18}/> Decision intelligence</button>
        <button className={`nav-item ${activeView === "evolution" ? "active" : ""}`} onClick={loadMemoryEvolution}><GitCompareArrows size={18}/> Memory evolution</button>
        <button className={`nav-item ${activeView === "timeline" ? "active" : ""}`} onClick={loadDecisionTimeline}><CalendarDays size={18}/> Decision timeline</button>
        <div className="sidebar-bottom">
          <div className="memory-card">
            <div className="memory-icon"><Sparkles size={17}/></div>
            <strong>Your team's memory</strong>
            <p>One place for decisions, discoveries and lessons.</p>
            <span><span className="pulse"/> LOCAL WORKSPACE</span>
          </div>
          <div className="profile"><div className="avatar">E</div><div><strong>Echo Workspace</strong><small>Prototype environment</small></div></div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="crumb">Workspace <span>/</span> <b>{{overview:"Overview",library:"Knowledge library",chat:"Ask Echo",graph:"Knowledge graph",decisions:"Decision intelligence",evolution:"Memory evolution",timeline:"Decision timeline"}[activeView]}</b></div>
          <div className="top-actions"><span className="status"><i/> System ready</span><div className="top-avatar">E</div></div>
        </header>

        {activeView === "overview" && <>
        <section className="welcome">
          <div>
            <div className="eyebrow"><Sparkles size={14}/> INTELLIGENCE, CONNECTED</div>
            <h1>Your organization,<br/><em>remembered.</em></h1>
            <p>Bring scattered knowledge together. Find the context, decisions and discoveries that move your work forward.</p>
          </div>
          <div className="orb-wrap"><div className="orb"><BrainCircuit size={58}/><span className="orbit orbit-one"/><span className="orbit orbit-two"/></div></div>
        </section>

        {notice && <div className="notice"><span>{notice}</span><button onClick={() => setNotice("")}><X size={15}/></button></div>}

        <section className="stats">
          <div className="stat-card"><div className="stat-top"><span>KNOWLEDGE SOURCES</span><Files size={17}/></div><strong>{documents.length.toString().padStart(2,"0")}</strong><small>Documents in memory</small></div>
          <div className="stat-card"><div className="stat-top"><span>MEMORY STATUS</span><Activity size={17}/></div><strong className="live-text">Active</strong><small>Local knowledge store</small></div>
          <div className="stat-card"><div className="stat-top"><span>AI ENGINE</span><Zap size={17}/></div><strong className="ai-text">Echo AI</strong><small>Gemini connection optional</small></div>
        </section>

        <section className="panel intelligence-dashboard" id="organizational-intelligence">
          <div className="panel-heading">
            <div>
              <div className="eyebrow"><Sparkles size={13}/> ORGANIZATIONAL INTELLIGENCE</div>
              <h2>Intelligence overview</h2>
            </div>
            <button className="secondary-button" onClick={loadOrganizationalIntelligence} disabled={overviewLoading}>
              <RefreshCw size={13} className={overviewLoading ? "refresh-spinning" : ""}/>
              {overviewLoading ? "Refreshing..." : "Refresh overview"}
            </button>
          </div>
          <p className="graph-intro">A unified view of the knowledge, decisions, changes, and dated events found across your stored sources. Refresh to run the latest source-grounded analyses.</p>
          <div className="intelligence-grid">
            <button className="intelligence-tile" onClick={loadKnowledgeGraph}>
              <span className="intelligence-icon icon-knowledge"><Network size={19}/></span>
              <span className="intelligence-label">Knowledge concepts</span>
              <strong>{overviewData.loaded ? overviewData.concepts : "—"}</strong>
              <small>Explore connected topics <ArrowUpRight size={12}/></small>
            </button>
            <button className="intelligence-tile" onClick={loadDecisions}>
              <span className="intelligence-icon icon-decisions"><BrainCircuit size={19}/></span>
              <span className="intelligence-label">Documented decisions</span>
              <strong>{overviewData.loaded ? overviewData.decisions : "—"}</strong>
              <small>Review evidence-backed decisions <ArrowUpRight size={12}/></small>
            </button>
            <button className="intelligence-tile" onClick={loadMemoryEvolution}>
              <span className="intelligence-icon icon-evolution"><GitCompareArrows size={19}/></span>
              <span className="intelligence-label">Memory findings</span>
              <strong>{overviewData.loaded ? overviewData.findings : "—"}</strong>
              <small>Inspect conflicts and updates <ArrowUpRight size={12}/></small>
            </button>
            <button className="intelligence-tile" onClick={loadDecisionTimeline}>
              <span className="intelligence-icon icon-timeline"><CalendarDays size={19}/></span>
              <span className="intelligence-label">Timeline events</span>
              <strong>{overviewData.loaded ? overviewData.events : "—"}</strong>
              <small>View dated organizational history <ArrowUpRight size={12}/></small>
            </button>
          </div>
          <div className="intelligence-footer">
            <span>{overviewData.loaded ? `Last refreshed ${overviewData.refreshedAt}` : "Not yet refreshed · Select Refresh overview to calculate current metrics"}</span>
            {overviewData.loaded && <span>{overviewData.errors.length ? `${overviewData.errors.length} analysis service(s) unavailable` : "All analysis services responded"}</span>}
          </div>
          {overviewData.errors.length > 0 && <div className="intelligence-errors">
            {overviewData.errors.map((error, index) => <p key={`${error}-${index}`}><AlertTriangle size={13}/>{error}</p>)}
          </div>}
          <p className="kg-method-note">Counts reflect the latest responses from the existing modules. Findings are evidence-based and may be zero when the uploaded sources do not support a result.</p>
        </section>

        </>}

        {activeView === "decisions" && decisionsOpen && <section className="panel decisions-panel" id="decision-intelligence">
          <div className="panel-heading">
            <div><div className="eyebrow">SOURCE-GROUNDED ORGANIZATIONAL MEMORY</div><h2>Decision intelligence</h2></div>
            <div className="graph-heading-actions">
              <button className="secondary-button" onClick={loadDecisions} disabled={decisionLoading}>Refresh analysis</button>
              <button className="icon-button" onClick={() => { setDecisionsOpen(false); setActiveView("overview"); }} aria-label="Close decisions"><X size={17}/></button>
            </div>
          </div>
          <p className="graph-intro">Find decisions documented in your uploaded sources, with their stated rationale, outcomes, and references.</p>
          {decisionLoading ? <div className="graph-empty">Reviewing uploaded knowledge...</div> : <>
            <div className="decision-summary">{decisionData.summary}</div>
            <div className="decision-meta"><span>Analysis: {decisionData.method || "source-grounded extraction"}</span><span>{decisionData.decisions?.length || 0} decision(s)</span></div>
            {decisionData.decisions?.length ? <div className="decision-list">
              {decisionData.decisions.map((d, i) => <article className="decision-card" key={`${d.title}-${i}`}>
                <div className="decision-card-top"><span className="decision-number">DECISION {String(i + 1).padStart(2, "0")}</span><span className="decision-status">{d.status}</span></div>
                <h3>{d.title}</h3>
                <p className="decision-main">{d.decision}</p>
                <div className="decision-fields">
                  <div><strong>Rationale</strong><p>{d.rationale || "Not stated in the cited source."}</p></div>
                  <div><strong>Outcome</strong><p>{d.outcome || "Not documented in the cited source."}</p></div>
                </div>
                <div className="decision-sources"><strong>ORIGINAL REFERENCES</strong>
                  {(d.sources || []).map((s, j) => <div className="decision-source" key={`${s.filename}-${j}`}>
                    <FileText size={14}/><span>{s.filename} · section {s.section}</span>
                    {s.excerpt && <small>{s.excerpt}</small>}
                  </div>)}
                </div>
              </article>)}
            </div> : <div className="decision-empty">
              <BrainCircuit size={28}/>
              <strong>No explicit decisions found</strong>
              <p>Echo does not count requirements, examples, or hypothetical scenarios as actual organizational decisions. Add meeting notes, decision logs, or project records to discover documented decisions.</p>
            </div>}
          </>}
          <p className="kg-method-note">Evidence-first prototype · decision statements are only shown with source references. Missing rationale or outcomes are explicitly marked as undocumented.</p>
        </section>}


        {activeView === "evolution" && memoryEvolutionOpen && <section className="panel evolution-panel" id="memory-evolution">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">CONTINUOUS ORGANIZATIONAL MEMORY</div>
              <h2>Memory evolution &amp; conflict detection</h2>
            </div>
            <div className="graph-heading-actions">
              <button className="secondary-button" onClick={loadMemoryEvolution} disabled={memoryEvolutionLoading}>
                <RefreshCw size={13}/> Refresh analysis
              </button>
              <button className="icon-button" onClick={() => { setMemoryEvolutionOpen(false); setActiveView("overview"); }} aria-label="Close Memory Evolution">
                <X size={17}/>
              </button>
            </div>
          </div>
          <p className="graph-intro">
            Compare knowledge across uploaded sources to identify explicitly documented conflicts,
            updates, and potentially outdated information. Every finding requires human review.
          </p>
          {memoryEvolutionLoading ? <div className="graph-empty">Comparing organizational knowledge...</div> : <>
            <div className="evolution-summary">{memoryEvolutionData.summary}</div>
            <div className="evolution-meta">
              <span>Analysis: {memoryEvolutionData.method || "source-grounded comparison"}</span>
              <span>{memoryEvolutionData.documents_compared || 0} document(s) compared</span>
              <span>{memoryEvolutionData.findings?.length || 0} finding(s)</span>
            </div>
            {memoryEvolutionData.findings?.length ? <div className="evolution-list">
              {memoryEvolutionData.findings.map((finding, index) => {
                const typeLabel = finding.type === "conflict" ? "Conflict"
                  : finding.type === "updated_information" ? "Updated information"
                  : "Potentially outdated";
                const TypeIcon = finding.type === "conflict" ? AlertTriangle
                  : finding.type === "updated_information" ? RefreshCw : Clock3;
                return <article className="evolution-card" key={`${finding.type}-${finding.title}-${index}`}>
                  <div className="evolution-card-top">
                    <span className={`evolution-type evolution-${finding.type}`}>
                      <TypeIcon size={13}/> {typeLabel}
                    </span>
                    <span className="evolution-review"><ShieldCheck size={13}/> Human review required</span>
                  </div>
                  <h3>{finding.title}</h3>
                  <p className="evolution-description">{finding.description}</p>
                  {finding.why_it_matters && <div className="evolution-impact">
                    <strong>WHY IT MATTERS</strong>
                    <p>{finding.why_it_matters}</p>
                  </div>}
                  <div className="evolution-sources">
                    <strong>SUPPORTING EVIDENCE</strong>
                    {(finding.sources || []).map((source, sourceIndex) =>
                      <div className="evolution-source" key={`${source.source_id || source.filename}-${sourceIndex}`}>
                        <div className="evolution-source-heading">
                          <FileText size={14}/>
                          <span>{source.filename} · section {source.section}</span>
                          {source.uploaded_at && <small>Uploaded {source.uploaded_at}</small>}
                        </div>
                        <p>{source.excerpt}</p>
                      </div>
                    )}
                  </div>
                </article>;
              })}
            </div> : <div className="evolution-empty">
              <GitCompareArrows size={29}/>
              <strong>No verified knowledge changes found</strong>
              <p>
                Echo only reports changes supported by multiple source passages. Different approaches
                are not automatically conflicts, and upload dates alone do not prove that information is newer.
              </p>
            </div>}
          </>}
          <p className="kg-method-note">
            Evidence-first prototype · findings cite at least two distinct documents and are never resolved automatically.
          </p>
        </section>}


        {activeView === "timeline" && timelineOpen && <section className="panel timeline-panel" id="decision-timeline">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">ORGANIZATIONAL MEMORY HISTORY</div>
              <h2>Decision timeline</h2>
            </div>
            <div className="graph-heading-actions">
              <button className="secondary-button" onClick={loadDecisionTimeline} disabled={timelineLoading}>
                <RefreshCw size={13}/> Refresh timeline
              </button>
              <button className="icon-button" onClick={() => { setTimelineOpen(false); setActiveView("overview"); }} aria-label="Close Decision Timeline">
                <X size={17}/>
              </button>
            </div>
          </div>
          <p className="graph-intro">
            Follow documented decisions, updates, reversals, and milestones in chronological order.
            Echo uses dates explicitly written in your sources and never substitutes upload dates.
          </p>
          {timelineLoading ? <div className="graph-empty">Building the organizational timeline...</div> : <>
            <div className="timeline-summary">{timelineData.summary}</div>
            <div className="timeline-meta">
              <span>Analysis: {timelineData.method || "source-grounded timeline"}</span>
              <span>{timelineData.documents_compared || 0} document(s) reviewed</span>
              <span>{timelineData.events?.length || 0} dated event(s)</span>
            </div>
            {timelineData.events?.length ? <div className="timeline-list">
              {timelineData.events.map((event, index) => {
                const Icon = event.event_type === "decision" ? BrainCircuit
                  : event.event_type === "update" ? RefreshCw
                  : event.event_type === "reversal" ? RotateCcw : CalendarDays;
                const label = event.event_type === "updated_information" ? "Update"
                  : event.event_type.charAt(0).toUpperCase() + event.event_type.slice(1);
                return <article className="timeline-event" key={`${event.date}-${event.event_type}-${index}`}>
                  <div className="timeline-rail">
                    <span className={`timeline-dot timeline-${event.event_type}`}><Icon size={15}/></span>
                    {index < timelineData.events.length - 1 && <span className="timeline-line"/>}
                  </div>
                  <div className="timeline-event-content">
                    <div className="timeline-event-top">
                      <time dateTime={event.date}>{new Date(`${event.date}T00:00:00`).toLocaleDateString(undefined, {year:"numeric", month:"short", day:"numeric"})}</time>
                      <span className={`timeline-type timeline-${event.event_type}`}>{label}</span>
                      <span className="timeline-status">{event.status || "Unspecified"}</span>
                    </div>
                    <h3>{event.title}</h3>
                    <p>{event.description}</p>
                    <div className="timeline-date-proof">Date evidence: “{event.date_evidence}”</div>
                    <div className="timeline-sources">
                      {(event.sources || []).map((source, sourceIndex) =>
                        <div className="timeline-source" key={`${source.filename}-${source.section}-${sourceIndex}`}>
                          <FileText size={13}/>
                          <span>{source.filename} · section {source.section}</span>
                          {source.excerpt && <small>{source.excerpt}</small>}
                        </div>
                      )}
                    </div>
                  </div>
                </article>;
              })}
            </div> : <div className="timeline-empty">
              <History size={29}/>
              <strong>No explicitly dated events found</strong>
              <p>
                Echo does not invent dates or use upload timestamps as event dates. Add meeting notes,
                decision records, or project reports that state exact dates to build a reliable timeline.
              </p>
            </div>}
          </>}
          <p className="kg-method-note">
            Evidence-first prototype · only full dates quoted from source passages are included. Event dates are not inferred from upload history.
          </p>
        </section>}

        {activeView === "graph" && graphOpen && <section className="panel graph-panel" id="knowledge-graph">
          <div className="panel-heading">
            <div><div className="eyebrow">CONNECTED ORGANIZATIONAL MEMORY</div><h2>Knowledge graph</h2></div>
            <div className="graph-heading-actions">
              <button className="secondary-button" onClick={loadKnowledgeGraph} disabled={graphLoading}>Refresh graph</button>
              <button className="icon-button" onClick={() => { setGraphOpen(false); setActiveView("overview"); }} aria-label="Close graph"><X size={17}/></button>
            </div>
          </div>
          <p className="graph-intro">Explore which uploaded documents share recurring concepts. Select any node to inspect its evidence.</p>
          <div className="graph-stats">
            <span><strong>{graph.stats.documents}</strong> documents</span>
            <span><strong>{graph.stats.concepts}</strong> concepts</span>
            <span><strong>{graph.stats.connections}</strong> connections</span>
          </div>
          {graphLoading ? <div className="graph-empty">Building the knowledge graph...</div> :
            graph.nodes.length === 0 ? <div className="graph-empty">Upload at least one readable PDF or TXT file to build the graph.</div> :
            <NeuralBrain3D
              graph={graph}
              onSelect={setSelectedGraphNode}
              selected={selectedGraphNode}
            />}
          {selectedGraphNode && <div className="graph-detail">
            <div className="eyebrow">SELECTED NODE · {selectedGraphNode.type.toUpperCase()}</div>
            <strong>{selectedGraphNode.filename || selectedGraphNode.label}</strong>
            <p>{selectedGraphNode.type === "document"
              ? `This source is connected to ${selectedGraphNode.concept_count} concepts shown in the graph.`
              : `This term appears across ${selectedGraphNode.document_count} document(s). The graph shows keyword overlap, not a verified semantic relationship.`}</p>
          </div>}
          <div className="graph-legend"><span><i className="legend-doc"/> Document</span><span><i className="legend-concept"/> Extracted concept</span><small>Prototype · keyword-based links</small></div>
        </section>}

        {activeView === "library" && <section className="content-grid single-view-grid">
          <div className="panel library-panel">
            <div className="panel-heading"><div><div className="eyebrow">YOUR KNOWLEDGE BASE</div><h2>Knowledge library</h2></div><button className="icon-button" onClick={() => fileRef.current?.click()}><Plus size={18}/></button></div>
            <div className="dropzone" onClick={() => fileRef.current?.click()}>
              <div className="upload-symbol"><UploadCloud size={23}/></div>
              <strong>{uploading ? "Adding to memory..." : "Add knowledge to Echo"}</strong>
              <span>Choose a PDF or TXT file · Max 12 MB</span>
              <button className="secondary-button" disabled={uploading}>{uploading ? "Uploading" : "Browse files"} <ArrowUpRight size={14}/></button>
            </div>
            <input ref={fileRef} type="file" accept=".pdf,.txt" hidden onChange={handleUpload}/>
            <div className="list-heading"><span>RECENT SOURCES</span><span>{documents.length} FILES</span></div>
            <div className="document-list">
              {documents.length === 0 ? <div className="empty"><FolderOpen size={25}/><span>No documents yet</span><small>Upload your first source to begin.</small></div> :
                documents.map(doc => <div className="document-row" key={doc.id}><div className="file-icon"><FileText size={18}/></div><div className="doc-info"><strong>{doc.filename}</strong><small>{doc.chunks} knowledge sections</small></div><CheckCircle2 size={17} className="check"/></div>)}
            </div>
          </div>

        </section>}

        {activeView === "chat" && <section className="content-grid single-view-grid">
          <div className="panel chat-panel" id="chat">
            <div className="panel-heading chat-heading"><div><div className="eyebrow">CONTEXTUAL INTELLIGENCE</div><h2>Ask Echo</h2><small className="chat-history-note"><History size={12}/> Conversation saved in this browser</small></div><div className="chat-heading-actions"><span className="online-pill"><i/> READY</span><button className="secondary-button clear-chat-button" type="button" onClick={clearConversation} disabled={asking || messages.length <= 1} title="Clear this conversation"><Trash2 size={13}/> Clear chat</button></div></div>
            <div className="chat-messages">
              {messages.map((m,i) => <div className={`message ${m.role}`} key={i}><div className="message-avatar">{m.role === "assistant" ? <BrainCircuit size={17}/> : "Y"}</div><div className="message-body"><div className="message-label">{m.role === "assistant" ? "ECHO ASSISTANT" : "YOU"}</div><p>{m.text}</p>{m.sources?.length > 0 && <div className="sources"><strong>SUPPORTING REFERENCES · {m.sources.length}</strong>{m.sources.map((s,j)=>{const sourceKey = `${i}-${j}`; const expanded = !!expandedSources[sourceKey]; return <div className="source-entry" key={sourceKey}><button type="button" className="source-toggle" onClick={() => toggleSource(i,j)} aria-expanded={expanded}><FileText size={13}/><span>{s.filename} · section {s.section}{Number.isFinite(Number(s.relevance)) ? ` · ${Math.round(Number(s.relevance) * 100)}% match` : ""}</span><ChevronDown size={14} className={expanded ? "source-chevron expanded" : "source-chevron"}/></button>{expanded && <div className="source-detail">{s.excerpt || s.text || "The API returned a source reference but no excerpt for this passage."}</div>}</div>})}</div>}{m.discoveries?.length > 0 && <div className="discovery-results">
                    <div className="discovery-title"><Network size={14}/> FORGOTTEN KNOWLEDGE FOUND <span>{m.discoveryScope === "cross-document" ? "CROSS-DOCUMENT" : "SAME DOCUMENT"}</span></div>
                    {m.discoveries.map((d,j)=><div className="discovery-item" key={j}>
                      <div><strong>{d.filename} · section {d.section}</strong><small>{Math.round(d.relevance * 100)}% local relevance · shared: {d.shared_terms.join(", ") || "related wording"}</small></div>
                      <p>{d.preview}</p>
                    </div>)}
                  </div>}</div></div>)}
              {asking && <div className="thinking"><span/><span/><span/> Echo is searching memory...</div>}
              <div ref={chatEndRef}/>
            </div>
            {messages.length === 1 && <div className="suggestions">{suggestions.map((s,i)=><button key={i} onClick={()=>ask(s)}>{s}<ArrowUpRight size={13}/></button>)}</div>}
            <form className="chat-input" onSubmit={e=>{e.preventDefault();ask();}}><Search size={18}/><input value={question} onChange={e=>setQuestion(e.target.value)} placeholder="Ask about a decision, project or past solution..."/><button disabled={!question.trim() || asking}><Send size={17}/></button></form>
            <div className="discovery-action">
              <button type="button" onClick={() => discover()} disabled={asking || !question.trim()}>
                <Network size={15}/> Discover forgotten knowledge
              </button>
              <small>Describe a current problem above to find related historical evidence.</small>
            </div>
            <div className="chat-foot">Echo uses your uploaded sources. Verify important decisions against the originals.</div>
          </div>
        </section>}
        {activeView === "overview" && <footer>PROJECT ECHO <span>·</span> TRIVORA 2026 <span>·</span> BUILD INTELLIGENT. SCALE LIMITLESS.</footer>}
      </main>
    </div>
  );
}
