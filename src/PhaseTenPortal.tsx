import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import type { CSSProperties } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  FileText,
  GitBranch,
  MessageCircleQuestion,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Radar,
  ScanText,
  Search,
  Sparkles,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { z } from 'zod';
import {
  evidenceStatuses,
  requirementStatuses,
  type RequirementStatus,
} from '../shared/analysis';
import {
  dependencyGraphSchema,
  type DependencyGraph,
} from '../shared/dependency-graph';
import {
  riskReadinessResultSchema,
  type RiskReadinessResult,
} from '../shared/risk-readiness';
import { scopeTwinSchema, type ScopeTwin } from '../shared/scope-twins';
import './phase-ten.css';

type RequirementView = {
  id: string;
  category: string;
  status: RequirementStatus;
  summary: string;
  reason: string;
  evidence: string | null;
  evidenceStatus: string;
  validationIssues: string[];
  sourcePositions: Array<{ start: number; end: number }>;
  clarificationEvidence: Array<{ answerId: string; questionId: string; answer: string; superseded: boolean }>;
};

type WorkspaceSnapshot = {
  source: string;
  requirements: RequirementView[];
  twins: ScopeTwin[];
  graph: DependencyGraph | null;
  readiness: RiskReadinessResult | null;
  questions: Array<{ id: string; prompt: string; status: string }>;
  answeredCount: number;
};

type Route = 'home' | 'workspace' | 'evidence' | 'twins' | 'graph' | 'risk' | 'clarify' | 'brief' | 'handoff';
type ApiHealth = { status: 'online' | 'offline'; geminiConfigured?: boolean };

const routeItems: Array<{ id: Route; label: string; description: string }> = [
  { id: 'workspace', label: 'New analysis', description: 'Paste and analyze a customer request' },
  { id: 'evidence', label: 'Evidence Lens', description: 'Review source evidence and requirement status' },
  { id: 'twins', label: 'Scope Twins', description: 'Compare hypothetical project interpretations' },
  { id: 'graph', label: 'Decision Canvas', description: 'Inspect requirement dependencies and blockers' },
  { id: 'risk', label: 'Risk Radar', description: 'Review rule-based readiness and risk' },
  { id: 'clarify', label: 'Clarification Lab', description: 'Record explicit client answers' },
  { id: 'brief', label: 'Brief Studio', description: 'Edit and review the traceable project brief' },
  { id: 'handoff', label: 'Developer Handoff', description: 'Review deliverables and developer prompt' },
];

const snapshotPayloadSchema = z.object({
  source: z.string(),
  req: z.array(z.unknown()).optional(),
  baseReq: z.array(z.unknown()).optional(),
  ambiguousTerms: z.array(z.unknown()).optional(),
  scopeTwins: z.array(z.unknown()).optional(),
  dependencyGraph: z.unknown().optional(),
  baseDependencyGraph: z.unknown().optional(),
  riskReadiness: z.unknown().optional(),
  baseRiskReadiness: z.unknown().optional(),
  clarificationState: z.unknown().optional(),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseRequirement(value: unknown, index: number, source: string): RequirementView | null {
  if (!isRecord(value)) return null;
  const status = requirementStatuses.find((candidate) => candidate === value.status);
  if (!status || typeof value.category !== 'string') return null;
  const summary = typeof value.summary === 'string'
    ? value.summary
    : typeof value.title === 'string'
      ? value.title
      : '';
  if (!summary) return null;
  const evidence = typeof value.evidence === 'string' ? value.evidence : null;
  const evidenceStatus = evidenceStatuses.find((candidate) => candidate === value.evidenceStatus) ??
    (evidence && source.includes(evidence) ? 'Verified Quote' : 'Unsupported');
  const positions = Array.isArray(value.sourcePositions)
    ? value.sourcePositions.flatMap((position) => {
      if (!isRecord(position) || typeof position.start !== 'number' || typeof position.end !== 'number') return [];
      if (source.slice(position.start, position.end) !== evidence) return [];
      return [{ start: position.start, end: position.end }];
    })
    : [];
  const clarificationEvidence = Array.isArray(value.clarificationEvidence)
    ? value.clarificationEvidence.flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.answerId !== 'string' || typeof entry.questionId !== 'string' ||
        typeof entry.answer !== 'string' || typeof entry.superseded !== 'boolean') return [];
      return [{
        answerId: entry.answerId,
        questionId: entry.questionId,
        answer: entry.answer,
        superseded: entry.superseded,
      }];
    })
    : [];
  return {
    id: typeof value.id === 'string' ? value.id : String(index),
    category: value.category,
    status,
    summary,
    reason: typeof value.reason === 'string'
      ? value.reason
      : typeof value.why === 'string'
        ? value.why
        : 'No explanation was provided.',
    evidence,
    evidenceStatus,
    validationIssues: Array.isArray(value.validationIssues)
      ? value.validationIssues.filter((issue): issue is string => typeof issue === 'string')
      : [],
    sourcePositions: positions,
    clarificationEvidence,
  };
}

function readWorkspaceSnapshot(): WorkspaceSnapshot | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem('scopetwin-v1') ?? 'null') as unknown;
    const parsed = snapshotPayloadSchema.safeParse(raw);
    if (!parsed.success || parsed.data.source.trim().length < 20) return null;
    const requirements = (parsed.data.req ?? parsed.data.baseReq ?? [])
      .map((item, index) => parseRequirement(item, index, parsed.data.source))
      .filter((item): item is RequirementView => item !== null);
    if (!requirements.length) return null;

    const twins = (parsed.data.scopeTwins ?? []).flatMap((item) => {
      const result = scopeTwinSchema.safeParse(item);
      return result.success ? [result.data] : [];
    });
    const graphResult = dependencyGraphSchema.safeParse(
      parsed.data.dependencyGraph ?? parsed.data.baseDependencyGraph,
    );
    const readinessResult = riskReadinessResultSchema.safeParse(
      parsed.data.riskReadiness ?? parsed.data.baseRiskReadiness,
    );
    const clarification = isRecord(parsed.data.clarificationState)
      ? parsed.data.clarificationState
      : null;
    const questions = Array.isArray(clarification?.questions)
      ? clarification.questions.flatMap((item, index) => {
        if (!isRecord(item) || typeof item.prompt !== 'string') return [];
        return [{
          id: typeof item.id === 'string' ? item.id : String(index),
          prompt: item.prompt,
          status: typeof item.status === 'string' ? item.status : 'pending',
        }];
      })
      : [];
    return {
      source: parsed.data.source,
      requirements,
      twins,
      graph: graphResult.success ? graphResult.data : null,
      readiness: readinessResult.success ? readinessResult.data : null,
      questions,
      answeredCount: questions.filter((question) => question.status === 'answered').length,
    };
  } catch {
    return null;
  }
}

function currentRoute(): Route {
  const value = window.location.hash.slice(1);
  return routeItems.find((item) => item.id === value)?.id ?? 'home';
}

function WorkspaceBento({ snapshot }: { snapshot: WorkspaceSnapshot | null }) {
  const counts = snapshot?.requirements.reduce<Record<RequirementStatus, number>>((result, item) => {
    result[item.status] += 1;
    return result;
  }, { Confirmed: 0, Unclear: 0, Missing: 0 });
  const features = [
    {
      id: 'evidence',
      title: 'Evidence Lens',
      description: 'Source-linked requirements with searchable verification detail.',
      icon: ScanText,
      metric: counts ? `${counts.Confirmed} confirmed · ${counts.Unclear} review · ${counts.Missing} missing` : 'Analyze a request to populate evidence',
      tone: 'mint',
    },
    {
      id: 'twins',
      title: 'Scope Twins',
      description: 'Compare distinct interpretations without promoting assumptions.',
      icon: GitBranch,
      metric: snapshot ? `${snapshot.twins.length} generated interpretations` : 'Request-specific alternatives appear after analysis',
      tone: 'blue',
    },
    {
      id: 'graph',
      title: 'Decision Canvas',
      description: 'Follow confirmed and hypothetical dependencies through the project.',
      icon: Network,
      metric: snapshot?.graph ? `${snapshot.graph.nodes.length} nodes · ${snapshot.graph.edges.length} links` : 'Dependency graph not available yet',
      tone: 'gold',
    },
    {
      id: 'risk',
      title: 'Risk Radar',
      description: 'Rule-based readiness, risk severity and a separate what-if simulator.',
      icon: Radar,
      metric: snapshot?.readiness ? `${snapshot.readiness.overallScore}% validated completeness` : 'Readiness is calculated after analysis',
      tone: 'mint',
    },
    {
      id: 'clarify',
      title: 'Clarification Lab',
      description: 'Capture explicit client answers and recalculate local project signals.',
      icon: MessageCircleQuestion,
      metric: snapshot ? `${snapshot.answeredCount} of ${snapshot.questions.length} questions answered` : 'Answers remain separate from source evidence',
      tone: 'blue',
    },
    {
      id: 'brief',
      title: 'Brief Studio',
      description: 'Review a traceable brief and prepare developer handoff materials.',
      icon: FileText,
      metric: snapshot ? 'Draft brief available · review before approval' : 'Generate a brief from validated analysis',
      tone: 'gold',
    },
  ] as const;

  return (
    <>
      {features.map(({ id, title, description, icon: Icon, metric, tone }, index) => (
        <a
          href={`#${id}`}
          className={`phase-ten-bento-card tone-${tone} phase-ten-reveal`}
          key={id}
          aria-label={`Open ${title}. ${description}`}
        >
          <div className="phase-ten-bento-topline">
            <span className="phase-ten-feature-icon"><Icon size={20} aria-hidden="true" /></span>
            <span className="phase-ten-feature-index">{String(index + 1).padStart(2, '0')}</span>
          </div>
          <h3>{title}</h3>
          <p>{description}</p>
          <div className="phase-ten-bento-preview">
            <span className="phase-ten-preview-status"><i aria-hidden="true" />{metric}</span>
            <ArrowRight size={15} aria-hidden="true" />
          </div>
        </a>
      ))}
    </>
  );
}

function EvidenceLensWorkbench({ snapshot }: { snapshot: WorkspaceSnapshot | null }) {
  const source = snapshot?.source ?? '';
  const requirements = snapshot?.requirements ?? [];
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | RequirementStatus>('All');
  const [selectedId, setSelectedId] = useState(requirements[0]?.id ?? '');
  const [sourcePercent, setSourcePercent] = useState(35);
  const [splitDragging, setSplitDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const separatorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!requirements.some((item) => item.id === selectedId)) {
      setSelectedId(requirements[0]?.id ?? '');
    }
  }, [requirements, selectedId]);

  useEffect(() => {
    if (!splitDragging) return;
    const handlePointerMove = (event: PointerEvent) => {
      const container = separatorRef.current?.parentElement;
      if (!container) return;
      const bounds = container.getBoundingClientRect();
      setSourcePercent(Math.max(28, Math.min(48, ((event.clientX - bounds.left) / bounds.width) * 100)));
    };
    const handlePointerUp = () => setSplitDragging(false);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp, { once: true });
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [splitDragging]);

  const selected = requirements.find((item) => item.id === selectedId);
  const filtered = requirements.filter((item) => {
    const matchesStatus = statusFilter === 'All' || item.status === statusFilter;
    const searchable = `${item.category} ${item.summary} ${item.reason} ${item.evidence ?? ''}`.toLowerCase();
    return matchesStatus && searchable.includes(query.trim().toLowerCase());
  });
  const quote = selected?.evidence && source.includes(selected.evidence) ? selected.evidence : '';
  const validatedPosition = selected?.sourcePositions.find((position) =>
    source.slice(position.start, position.end) === quote,
  );
  const quoteStart = quote
    ? validatedPosition?.start ?? source.indexOf(quote)
    : -1;
  const quoteEnd = quoteStart + quote.length;

  function resizeByKeyboard(direction: -1 | 1) {
    setSourcePercent((value) => Math.max(28, Math.min(48, value + direction * 3)));
  }

  async function copyQuote() {
    if (!selected?.evidence) return;
    try {
      await navigator.clipboard.writeText(selected.evidence);
      setCopied(true);
      setCopyError('');
      window.setTimeout(() => setCopied(false), 1600);
    } catch (error) {
      setCopied(false);
      setCopyError(error instanceof Error ? `Could not copy the quotation: ${error.message}` : 'Could not copy the quotation.');
    }
  }

  if (!snapshot) {
    return (
      <section className="phase-ten-empty-state">
        <ScanText size={28} aria-hidden="true" />
        <h1>Analyze a request to inspect evidence</h1>
        <p>Source quotes, verification states and requirement counts will appear here after analysis.</p>
        <a className="primary" href="#workspace">Start analysis <ArrowRight size={16} aria-hidden="true" /></a>
      </section>
    );
  }

  return (
    <section className="phase-ten-evidence" aria-label="Evidence Lens workspace">
      <div className="phase-ten-module-heading">
        <div>
          <span className="eyebrow">SOURCE-ANCHORED REQUIREMENTS</span>
          <h1>Evidence Lens</h1>
          <p>Choose a requirement to highlight its exact quotation and inspect how it was validated.</p>
        </div>
        <span className="phase-ten-requirement-total">{filtered.length} of {requirements.length} requirements</span>
      </div>
      <div
        className="phase-ten-evidence-grid"
        style={{ '--evidence-source-width': `${sourcePercent}%` } as CSSProperties}
      >
        <section className="phase-ten-source-pane" aria-label="Original customer request">
          <div className="phase-ten-pane-heading">
            <div><span className="eyebrow">CUSTOMER WORDING</span><h3>Original request</h3></div>
            {quote && <button className="textbtn" type="button" onClick={() => void copyQuote()} aria-label={copied ? 'Quotation copied' : 'Copy supporting quotation'}>{copied ? <Check size={15} /> : <FileText size={15} />}{copied ? 'Copied' : 'Copy quote'}</button>}
          </div>
          <p className="phase-ten-source-text" aria-label="Original request with selected evidence highlighted">
            {quoteStart >= 0 ? (
              <>
                {source.slice(0, quoteStart)}
                <mark data-evidence-highlight>{source.slice(quoteStart, quoteEnd)}</mark>
                {source.slice(quoteEnd)}
              </>
            ) : source}
          </p>
          <div className="phase-ten-source-footer">
            <span>{source.length.toLocaleString()} characters</span>
            {selected && quoteStart >= 0 && <span>Source positions {quoteStart}–{quoteEnd}</span>}
          </div>
          {copyError && <p className="phase-ten-evidence-warning" role="status">{copyError}</p>}
        </section>

        <div
          ref={separatorRef}
          className="phase-ten-evidence-separator"
          role="separator"
          aria-label="Resize source and requirement panes"
          aria-orientation="vertical"
          aria-valuemin={28}
          aria-valuemax={48}
          aria-valuenow={Math.round(sourcePercent)}
          tabIndex={0}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            setSplitDragging(true);
          }}
          onPointerUp={() => setSplitDragging(false)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') resizeByKeyboard(-1);
            if (event.key === 'ArrowRight') resizeByKeyboard(1);
          }}
        />

        <section className="phase-ten-requirements-pane" aria-label="Requirement review">
          <div className="phase-ten-pane-heading">
            <div><span className="eyebrow">VALIDATION RESULTS</span><h3>Requirements</h3></div>
            <span>{filtered.length} shown</span>
          </div>
          <label className="phase-ten-search">
            <Search size={16} aria-hidden="true" />
            <span className="sr-only">Search requirements</span>
            <input
              type="search"
              name="requirement-search"
              autoComplete="off"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search requirements…"
            />
          </label>
          <div className="phase-ten-status-filters" role="group" aria-label="Filter requirements by status">
            {(['All', ...requirementStatuses] as const).map((status) => (
              <button
                type="button"
                key={status}
                aria-pressed={statusFilter === status}
                className={statusFilter === status ? 'selected' : ''}
                onClick={() => setStatusFilter(status)}
              >
                {status}
              </button>
            ))}
          </div>
          <div className="phase-ten-requirement-list">
            {filtered.map((requirement) => (
              <button
                key={requirement.id}
                type="button"
                className={`phase-ten-requirement status-${requirement.status.toLowerCase()} ${selectedId === requirement.id ? 'selected' : ''}`}
                aria-pressed={selectedId === requirement.id}
                onClick={() => setSelectedId(requirement.id)}
              >
                <span className="phase-ten-requirement-meta">
                  <span>{requirement.category}</span>
                  <span>{requirement.status}</span>
                </span>
                <strong>{requirement.summary}</strong>
                <small className="phase-ten-requirement-status">{requirement.evidenceStatus}</small>
                {requirement.evidence && <q>{requirement.evidence}</q>}
              </button>
            ))}
            {filtered.length === 0 && (
              <div className="phase-ten-inline-empty">
                <h4>No matching requirements</h4>
                <p>Change the search or status filter to see more results.</p>
              </div>
            )}
          </div>
        </section>

        <aside className="phase-ten-evidence-inspector" aria-label="Selected requirement details" aria-live="polite">
          <span className="eyebrow">INSPECTOR</span>
          {selected ? (
            <>
              <div className={`phase-ten-evidence-badge evidence-${selected.evidenceStatus.toLowerCase().replace(/\s+/g, '-')}`}>
                {selected.evidenceStatus}
              </div>
              <h3>{selected.summary}</h3>
              <p>{selected.reason}</p>
              <dl>
                <div><dt>Category</dt><dd>{selected.category}</dd></div>
                <div><dt>Requirement status</dt><dd>{selected.status}</dd></div>
              </dl>
              {selected.evidence ? (
                source.includes(selected.evidence) ? (
                  <blockquote>
                    <span>Exact supporting quotation</span>
                    <q>{selected.evidence}</q>
                    {quoteStart >= 0 && <small>Character range {quoteStart}–{quoteEnd}</small>}
                  </blockquote>
                ) : (
                  <div className="phase-ten-evidence-warning" role="status">
                    The reported quotation does not exactly match the saved request and is not highlighted.
                  </div>
                )
              ) : (
                <div className="phase-ten-evidence-warning">No original-request quotation is attached. This item is not source-confirmed.</div>
              )}
              {selected.validationIssues.length > 0 && (
                <div className="phase-ten-validation-issues">
                  <strong>Validation notes</strong>
                  <ul>{selected.validationIssues.map((issue, index) => <li key={`${selected.id}-${index}`}>{issue}</li>)}</ul>
                </div>
              )}
              {selected.clarificationEvidence.filter((item) => !item.superseded).map((item) => (
                <blockquote className="phase-ten-clarification-evidence" key={item.answerId}>
                  <span>Client clarification · {item.questionId}</span>
                  <q>{item.answer}</q>
                  <small>Answer reference {item.answerId}</small>
                </blockquote>
              ))}
            </>
          ) : <p>Select a requirement to see its evidence trail.</p>}
        </aside>
      </div>
      <p className="phase-ten-evidence-note">
        Confirmed items require verified source quotations or explicit client answers; analysis suggestions remain separate.
      </p>
    </section>
  );
}

function ScopeTwinsWorkbench({ snapshot }: { snapshot: WorkspaceSnapshot | null }) {
  const twins = snapshot?.twins ?? [];
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedId, setExpandedId] = useState('');

  useEffect(() => {
    setSelectedIds((current) => {
      const valid = current.filter((id) => twins.some((twin) => twin.id === id));
      if (valid.length) return valid.slice(0, 3);
      return twins.slice(0, Math.min(2, twins.length)).map((twin) => twin.id);
    });
  }, [twins]);

  const selectedTwins = twins.filter((twin) => selectedIds.includes(twin.id));
  const confirmedRequirements = snapshot?.requirements.filter((requirement) =>
    requirement.status === 'Confirmed' &&
    (requirement.evidenceStatus === 'Verified Quote' || requirement.clarificationEvidence.some((item) => !item.superseded)),
  ) ?? [];

  function toggleTwin(id: string) {
    setSelectedIds((current) => {
      if (current.includes(id)) {
        return current.length > 1 ? current.filter((candidate) => candidate !== id) : current;
      }
      return current.length < 3 ? [...current, id] : current;
    });
  }

  if (!snapshot || twins.length === 0) {
    return (
      <section className="phase-ten-empty-state">
        <GitBranch size={28} aria-hidden="true" />
        <h1>No request-specific Scope Twins yet</h1>
        <p>Live analysis generates plausible interpretations from the request. Local demo mode intentionally does not invent alternatives.</p>
        <a className="primary" href="#workspace">Analyze a request <ArrowRight size={16} aria-hidden="true" /></a>
      </section>
    );
  }

  const rows: Array<{ id: string; title: string; content: (twin: ScopeTwin) => string[]; hypothetical?: boolean }> = [
    { id: 'features', title: 'Proposed features', content: (twin) => twin.proposedFeatures, hypothetical: true },
    { id: 'assumptions', title: 'Assumptions', content: (twin) => twin.assumptions, hypothetical: true },
    { id: 'decisions', title: 'Unresolved decisions', content: (twin) => twin.unresolvedDecisions },
    { id: 'dependencies', title: 'Dependencies', content: (twin) => twin.dependencies, hypothetical: true },
    { id: 'risks', title: 'Potential risks', content: (twin) => twin.potentialRisks },
  ];

  return (
    <section className="phase-ten-twins-workspace" aria-label="Scope Twins comparison">
      <header className="phase-ten-module-heading">
        <div>
          <span className="eyebrow">MULTIPLE PLAUSIBLE SCOPES</span>
          <h1>Compare Scope Twins</h1>
          <p>Choose up to 3 interpretations to compare. Selection is for exploration only; it does not confirm assumptions.</p>
        </div>
        <a className="secondary" href="#clarify">Ask the client <ArrowRight size={15} aria-hidden="true" /></a>
      </header>
      <div className="phase-ten-twin-selectors" role="group" aria-label="Select interpretations to compare">
        {twins.map((twin) => {
          const selected = selectedIds.includes(twin.id);
          return (
            <button
              type="button"
              key={twin.id}
              className={`phase-ten-twin-selector ${selected ? 'selected' : ''}`}
              aria-pressed={selected}
              onClick={() => toggleTwin(twin.id)}
              disabled={!selected && selectedIds.length >= 3}
            >
              <span className="phase-ten-twin-selector-check">{selected && <Check size={13} aria-hidden="true" />}</span>
              <span><strong>{twin.title}</strong><small>{twin.relativeComplexity} relative complexity</small></span>
            </button>
          );
        })}
      </div>
      <div className="phase-ten-twin-matrix-scroll" role="region" aria-label="Side-by-side interpretation comparison" tabIndex={0}>
        <table className="phase-ten-twin-matrix">
          <thead>
            <tr>
              <th scope="col">Scope dimension</th>
              {selectedTwins.map((twin) => <th scope="col" key={twin.id}>{twin.title}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Interpretation</th>
              {selectedTwins.map((twin) => (
                <td key={twin.id}>
                  <p>{twin.description}</p>
                  <details open={expandedId === twin.id}>
                    <summary onClick={(event) => {
                      event.preventDefault();
                      setExpandedId(expandedId === twin.id ? '' : twin.id);
                    }}>
                      Why this interpretation is plausible
                      {expandedId === twin.id ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </summary>
                    {twin.sourceEvidence && <blockquote><q>{twin.sourceEvidence}</q></blockquote>}
                    <p>{twin.rationale}</p>
                  </details>
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row">Confirmed requirements preserved</th>
              {selectedTwins.map((twin) => (
                <td key={twin.id}>
                  <ul className="phase-ten-confirmed-list">
                    {confirmedRequirements.map((requirement) => (
                      <li key={requirement.id}>
                        <span className="phase-ten-confirmed-marker">Confirmed</span>
                        <strong>{requirement.category}: {requirement.summary}</strong>
                        {requirement.evidence && <q>{requirement.evidence}</q>}
                      </li>
                    ))}
                    {confirmedRequirements.length === 0 && <li>No source-confirmed requirements are available.</li>}
                  </ul>
                </td>
              ))}
            </tr>
            {rows.map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  {row.title}
                  {row.hypothetical && <small>Hypothetical</small>}
                </th>
                {selectedTwins.map((twin) => (
                  <td key={twin.id}>
                    {row.content(twin).length ? (
                      <ul className={row.hypothetical ? 'is-hypothetical' : ''}>
                        {row.content(twin).map((value, index) => <li key={`${row.id}-${index}`}>{value}</li>)}
                      </ul>
                    ) : <span className="phase-ten-no-items">None listed</span>}
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row">Relative complexity</th>
              {selectedTwins.map((twin) => <td key={twin.id}><span className="phase-ten-complexity">{twin.relativeComplexity}</span></td>)}
            </tr>
          </tbody>
        </table>
      </div>
      <aside className="phase-ten-hypothesis-note" role="note">
        <Sparkles size={16} aria-hidden="true" />
        <p>Proposed features, assumptions and dependencies are hypotheses—not client requirements. Record intent explicitly in Clarification Lab before treating them as confirmed.</p>
      </aside>
    </section>
  );
}

function CommandPalette({
  onClose,
  onToggleSidebar,
  onToggleMotion,
}: {
  onClose: () => void;
  onToggleSidebar: () => void;
  onToggleMotion: () => void;
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const commands = useMemo(() => {
    const navigableRoutes = [
      { id: 'home', label: 'Home', description: 'Return to the ScopeTwin landing page' },
      ...routeItems,
    ];
    const routeCommands = navigableRoutes.filter((item) =>
      `${item.label} ${item.description}`.toLowerCase().includes(query.trim().toLowerCase()),
    );
    const actions = [
      { id: 'compact-sidebar', label: 'Toggle compact sidebar', description: 'Expand or collapse workspace navigation', action: onToggleSidebar },
      { id: 'ambient-motion', label: 'Toggle ambient motion', description: 'Pause or resume decorative motion', action: onToggleMotion },
    ].filter((item) => `${item.label} ${item.description}`.toLowerCase().includes(query.trim().toLowerCase()));
    return [...routeCommands.map((item) => ({ ...item, action: () => { window.location.hash = item.id; } })), ...actions];
  }, [query, onToggleMotion, onToggleSidebar]);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    inputRef.current?.focus();
    document.body.classList.add('phase-ten-palette-open');
    return () => {
      document.body.classList.remove('phase-ten-palette-open');
      previousFocus?.focus();
    };
  }, []);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  function chooseActive() {
    const command = commands[activeIndex];
    if (!command) return;
    command.action();
    onClose();
  }

  return (
    <div
      className="phase-ten-palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="phase-ten-command-palette"
        role="dialog"
        aria-modal="true"
        aria-labelledby="phase-ten-palette-title"
        ref={dialogRef}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActiveIndex((index) => (index + 1) % Math.max(commands.length, 1));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIndex((index) => (index - 1 + commands.length) % Math.max(commands.length, 1));
          } else if (event.key === 'Enter' && commands.length) {
            event.preventDefault();
            chooseActive();
          } else if (event.key === 'Tab') {
            const focusable = dialogRef.current?.querySelectorAll<HTMLElement>('input,button,[href]');
            if (!focusable?.length) return;
            const first = focusable[0]!;
            const last = focusable[focusable.length - 1]!;
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first.focus();
            }
          }
        }}
      >
        <div className="phase-ten-palette-search">
          <Search size={18} aria-hidden="true" />
          <label className="sr-only" htmlFor="phase-ten-command-search">Search commands</label>
          <input
            ref={inputRef}
            id="phase-ten-command-search"
            type="search"
            name="command-search"
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search pages and actions…"
            aria-controls="phase-ten-command-results"
            aria-activedescendant={commands[activeIndex] ? `phase-ten-command-${commands[activeIndex].id}` : undefined}
          />
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Close command palette"><X size={16} /></button>
        </div>
        <div id="phase-ten-palette-title" className="phase-ten-palette-label">NAVIGATION & QUICK ACTIONS</div>
        <div className="phase-ten-command-results" id="phase-ten-command-results" role="listbox" aria-label="Command results">
          {commands.map((command, index) => (
            'id' in command && 'action' in command ? (
              <button
                type="button"
                id={`phase-ten-command-${command.id}`}
                role="option"
                aria-selected={activeIndex === index}
                className={`phase-ten-command-option ${activeIndex === index ? 'active' : ''}`}
                key={command.id}
                onClick={() => {
                  command.action();
                  onClose();
                }}
                onMouseEnter={() => setActiveIndex(index)}
              >
                <span><strong>{command.label}</strong><small>{command.description}</small></span>
                {'id' in command && (command.id === 'home' || routeItems.some((item) => item.id === command.id)) && <ArrowRight size={15} aria-hidden="true" />}
              </button>
            ) : null
          ))}
          {commands.length === 0 && <p className="phase-ten-command-empty">No commands match “{query}”.</p>}
        </div>
        <footer><span><kbd>↑</kbd><kbd>↓</kbd> navigate</span><span><kbd>Enter</kbd> select</span><span><kbd>Esc</kbd> close</span></footer>
      </section>
    </div>
  );
}

function modeFromSidebar(): 'live' | 'demo' | 'unknown' {
  const text = document.querySelector('#root .sidebottom')?.textContent?.toLowerCase() ?? '';
  if (text.includes('local demo')) return 'demo';
  if (text.includes('live gemini')) return 'live';
  return 'unknown';
}

function PhaseTenPortalRoot() {
  const [route, setRoute] = useState<Route>(currentRoute);
  const routeRef = useRef(route);
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(readWorkspaceSnapshot);
  const [featureHost, setFeatureHost] = useState<HTMLElement | null>(null);
  const [contentHost, setContentHost] = useState<HTMLElement | null>(null);
  const [toolbarHost, setToolbarHost] = useState<HTMLElement | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [compactSidebar, setCompactSidebar] = useState(() => {
    try {
      return localStorage.getItem('scopetwin-compact-sidebar') === 'true';
    } catch {
      return false;
    }
  });
  const [motionPaused, setMotionPaused] = useState(() => {
    try {
      return localStorage.getItem('scopetwin-motion-paused') === 'true';
    } catch {
      return false;
    }
  });
  const [mode, setMode] = useState<'live' | 'demo' | 'unknown'>(modeFromSidebar);
  const [apiHealth, setApiHealth] = useState<ApiHealth | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const workspaceRoutes = route !== 'home' && route !== 'brief' && route !== 'handoff';
  const routeIndex = routeItems.findIndex((item) => item.id === route);

  useEffect(() => {
    const updateRoute = () => {
      const nextRoute = currentRoute();
      if (nextRoute !== routeRef.current) {
        routeRef.current = nextRoute;
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
      setRoute(nextRoute);
      setSnapshot(readWorkspaceSnapshot());
      setMode(modeFromSidebar());
    };
    window.addEventListener('hashchange', updateRoute);
    window.addEventListener('focus', updateRoute);
    return () => {
      window.removeEventListener('hashchange', updateRoute);
      window.removeEventListener('focus', updateRoute);
    };
  }, []);

  useEffect(() => {
    const root = document.getElementById('root');
    if (!root) return;
    const updateTargets = () => {
      const onHome = route === 'home';
      const featureTarget = onHome ? root.querySelector<HTMLElement>('.featuregrid') : null;
      const contentTarget = route === 'evidence' || route === 'twins'
        ? root.querySelector<HTMLElement>('.content')
        : null;
      const toolbarTarget = workspaceRoutes ? root.querySelector<HTMLElement>('.topbar') : null;
      setFeatureHost((current) => current === featureTarget ? current : featureTarget);
      setContentHost((current) => current === contentTarget ? current : contentTarget);
      setToolbarHost((current) => current === toolbarTarget ? current : toolbarTarget);
      const nextMode = modeFromSidebar();
      setMode((current) => current === nextMode ? current : nextMode);
    };
    updateTargets();
    const observer = new MutationObserver(updateTargets);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [route, workspaceRoutes]);

  useEffect(() => {
    document.body.classList.toggle('phase-ten-home', route === 'home');
    document.body.classList.toggle('phase-ten-evidence-active', route === 'evidence');
    document.body.classList.toggle('phase-ten-twins-active', route === 'twins');
    document.body.classList.toggle('phase-ten-sidebar-collapsed', compactSidebar);
    document.body.classList.toggle('phase-ten-motion-paused', motionPaused);
    return () => {
      document.body.classList.remove(
        'phase-ten-home',
        'phase-ten-evidence-active',
        'phase-ten-twins-active',
        'phase-ten-sidebar-collapsed',
        'phase-ten-motion-paused',
      );
    };
  }, [route, compactSidebar, motionPaused]);

  useEffect(() => {
    const mainContent = document.querySelector<HTMLElement>('#root .content');
    if (!mainContent || mainContent.id) return;
    mainContent.id = 'phase-ten-main-content';
    mainContent.tabIndex = -1;
    return () => {
      if (mainContent.id === 'phase-ten-main-content') {
        mainContent.removeAttribute('id');
        mainContent.removeAttribute('tabindex');
      }
    };
  }, [route, contentHost]);

  useEffect(() => {
    if (!workspaceRoutes) {
      setApiHealth(null);
      return;
    }
    let active = true;
    const checkHealth = async () => {
      try {
        const response = await fetch('/api/health', { cache: 'no-store' });
        const raw = await response.json() as unknown;
        const data = isRecord(raw) && raw.status === 'ok' && typeof raw.geminiConfigured === 'boolean'
          ? { status: 'online' as const, geminiConfigured: raw.geminiConfigured }
          : null;
        if (!active) return;
        setApiHealth(response.ok && data ? data : { status: 'offline' });
      } catch {
        if (active) setApiHealth({ status: 'offline' });
      }
    };
    void checkHealth();
    const interval = window.setInterval(() => void checkHealth(), 30000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [workspaceRoutes]);

  useEffect(() => {
    if (!workspaceRoutes) return;
    const sidebar = document.querySelector('#root .sidebar');
    if (!sidebar) return;
    const observer = new MutationObserver(() => setMode(modeFromSidebar()));
    observer.observe(sidebar, { childList: true, subtree: true, characterData: true });
    setMode(modeFromSidebar());
    return () => observer.disconnect();
  }, [workspaceRoutes]);

  useEffect(() => {
    if (!paletteOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPaletteOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [paletteOpen]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  useEffect(() => {
    const app = document.querySelector<HTMLElement>('#root .app');
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta || !app) return;
    const updateThemeColor = () => {
      const color = window.getComputedStyle(app).getPropertyValue('--bg').trim();
      if (color) meta.content = color;
    };
    updateThemeColor();
    const observer = new MutationObserver(updateThemeColor);
    observer.observe(app, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, [route]);

  useEffect(() => {
    const navItems = document.querySelectorAll<HTMLButtonElement>('#root .sidebar .navitem');
    for (const item of navItems) {
      if (compactSidebar) {
        const label = item.textContent?.replace(/\s+/g, ' ').trim() ?? 'Workspace navigation';
        item.setAttribute('aria-label', label);
        item.title = label;
      } else {
        item.removeAttribute('aria-label');
        item.removeAttribute('title');
      }
    }
  }, [compactSidebar, route]);

  useEffect(() => {
    if (route !== 'home' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const hero = document.querySelector<HTMLElement>('#root .orb');
    if (!hero) return;
    const move = (event: PointerEvent) => {
      const bounds = hero.getBoundingClientRect();
      const x = (event.clientX - (bounds.left + bounds.width / 2)) / bounds.width;
      const y = (event.clientY - (bounds.top + bounds.height / 2)) / bounds.height;
      hero.style.setProperty('--particle-x', `${Math.max(-1, Math.min(1, x)) * 7}px`);
      hero.style.setProperty('--particle-y', `${Math.max(-1, Math.min(1, y)) * 7}px`);
    };
    const reset = () => {
      hero.style.removeProperty('--particle-x');
      hero.style.removeProperty('--particle-y');
    };
    hero.addEventListener('pointermove', move, { passive: true });
    hero.addEventListener('pointerleave', reset);
    return () => {
      hero.removeEventListener('pointermove', move);
      hero.removeEventListener('pointerleave', reset);
      reset();
    };
  }, [route]);

  useEffect(() => {
    if (route !== 'home') return;
    const revealObserver = 'IntersectionObserver' in window
      ? new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add('is-visible');
          revealObserver?.unobserve(entry.target);
        }
      }, { threshold: 0.12 })
      : null;
    const observeRevealTargets = () => {
      document.querySelectorAll<HTMLElement>('#root .section, #root .featuregrid > .phase-ten-bento-card')
        .forEach((element) => {
          element.classList.add('phase-ten-reveal');
          if (revealObserver) {
            revealObserver.observe(element);
          } else {
            element.classList.add('is-visible');
          }
        });
    };
    observeRevealTargets();
    const mutationObserver = new MutationObserver(observeRevealTargets);
    const featureGrid = document.querySelector('#root .featuregrid');
    if (featureGrid && revealObserver) mutationObserver.observe(featureGrid, { childList: true });
    return () => {
      mutationObserver.disconnect();
      revealObserver?.disconnect();
      document.querySelectorAll('.phase-ten-reveal').forEach((element) => element.classList.remove('is-visible'));
    };
  }, [route, featureHost]);

  function toggleSidebar() {
    setCompactSidebar((value) => {
      const next = !value;
      try {
        localStorage.setItem('scopetwin-compact-sidebar', String(next));
      } catch {
        setAnnouncement('Sidebar preference could not be saved for this browser.');
      }
      return next;
    });
  }

  function toggleMotion() {
    setMotionPaused((value) => {
      const next = !value;
      try {
        localStorage.setItem('scopetwin-motion-paused', String(next));
      } catch {
        setAnnouncement('Motion preference could not be saved for this browser.');
      }
      return next;
    });
  }

  const statusText = apiHealth === null
    ? 'Checking API…'
    : apiHealth.status === 'offline'
      ? 'API offline'
      : mode === 'demo'
        ? 'Local demo · no AI requests'
        : mode === 'live'
          ? apiHealth.geminiConfigured ? 'Live Gemini · API online' : 'Live mode · Gemini not configured'
          : apiHealth.geminiConfigured ? 'API online · Gemini configured' : 'API online · Gemini not configured';

  const routeProgress = Math.max(0, Math.round(((routeIndex + 1) / routeItems.length) * 100));

  useEffect(() => {
    if (route !== 'home') window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  return (
    <>
      {featureHost && createPortal(<WorkspaceBento snapshot={snapshot} />, featureHost)}
      {contentHost && route === 'evidence' && createPortal(
        <EvidenceLensWorkbench snapshot={snapshot} />,
        contentHost,
      )}
      {contentHost && route === 'twins' && createPortal(
        <ScopeTwinsWorkbench snapshot={snapshot} />,
        contentHost,
      )}
      {toolbarHost && createPortal(
        <div className="phase-ten-toolbar">
          <span
            className={`phase-ten-api-state ${apiHealth?.status === 'offline' ? 'offline' : apiHealth?.status === 'online' ? 'online' : 'checking'}`}
            title={statusText}
            aria-label={statusText}
            role="status"
            aria-live="polite"
          >
            {apiHealth?.status === 'offline' ? <WifiOff size={14} aria-hidden="true" /> : <Wifi size={14} aria-hidden="true" />}
            <span>{statusText}</span>
          </span>
          <button
            type="button"
            className="phase-ten-toolbar-button"
            onClick={toggleSidebar}
            aria-label={compactSidebar ? 'Expand workspace sidebar' : 'Collapse workspace sidebar'}
            title={compactSidebar ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {compactSidebar ? <PanelLeftOpen size={17} aria-hidden="true" /> : <PanelLeftClose size={17} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="phase-ten-command-trigger"
            onClick={() => setPaletteOpen(true)}
            aria-label="Open command palette"
            title="Open command palette (Ctrl or Command + K)"
          >
            <Sparkles size={15} aria-hidden="true" /><span>Commands</span><kbd>Ctrl K</kbd>
          </button>
          <span className="phase-ten-workflow-progress" role="progressbar" aria-label="Workflow position" aria-valuemin={0} aria-valuemax={100} aria-valuenow={routeProgress}>
            <i style={{ width: `${routeProgress}%` }} />
          </span>
        </div>,
        toolbarHost,
      )}
      {route === 'home' && (
        <div className="phase-ten-home-tools">
          <button type="button" className="phase-ten-command-trigger" onClick={() => setPaletteOpen(true)} aria-label="Open command palette">
            <Sparkles size={15} aria-hidden="true" /><span>Quick navigation</span><kbd>Ctrl K</kbd>
          </button>
          <button type="button" className="phase-ten-motion-toggle" onClick={toggleMotion} aria-pressed={motionPaused}>
            <Moon size={14} aria-hidden="true" />{motionPaused ? 'Resume motion' : 'Pause motion'}
          </button>
        </div>
      )}
      {workspaceRoutes && routeProgress > 0 && (
        <div className="phase-ten-skip-wrap">
          <a className="phase-ten-skip-link" href="#phase-ten-main-content">Skip to main content</a>
        </div>
      )}
      {paletteOpen && (
        <CommandPalette
          onClose={() => setPaletteOpen(false)}
          onToggleSidebar={toggleSidebar}
          onToggleMotion={toggleMotion}
        />
      )}
      <span className="phase-ten-live-announcement" role="status" aria-live="polite">{announcement}</span>
    </>
  );
}

export function mountPhaseTenPortal(container: HTMLElement): Root {
  const root = createRoot(container);
  root.render(<PhaseTenPortalRoot />);
  return root;
}
