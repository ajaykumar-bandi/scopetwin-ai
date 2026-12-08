import { createRoot, type Root } from 'react-dom/client';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clipboard,
  FileText,
  Printer,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  applyBriefManualEdits,
  briefGenerationRequestSchema,
  briefSectionIds,
  briefSectionTitle,
  briefWorkspaceStateSchema,
  createDeveloperHandoff,
  serializeBriefMarkdown,
  serializeBriefReviewJson,
  serializeBriefSectionMarkdown,
  serializeBriefText,
  type BriefGenerationRequest,
  type BriefItem,
  type BriefManualEdit,
  type BriefManualEditEvent,
  type BriefSection,
  type BriefWorkspaceState,
  type ProjectBrief,
} from '../shared/brief';
import { generateBrief, BriefApiError } from './brief-api';
import './brief-studio.css';

type AppPage = 'brief' | 'handoff';
type HandoffTab = 'projectBrief' | 'deliverables' | 'technicalConsiderations' | 'developerPrompt';

type InputResult = {
  data: BriefGenerationRequest | null;
  error: string;
};

const handoffTabs: Array<{ id: HandoffTab; title: string }> = [
  { id: 'projectBrief', title: 'Project Brief' },
  { id: 'deliverables', title: 'Deliverables' },
  { id: 'technicalConsiderations', title: 'Technical Considerations' },
  { id: 'developerPrompt', title: 'Developer Prompt' },
];

const emptyWorkspaceState: BriefWorkspaceState = {
  generationInputKey: null,
  generatedBrief: null,
  previousVersion: null,
  manualEdits: [],
  manualEditHistory: [],
  checkedDeliverableIds: [],
  approvedAt: null,
  blockersAcknowledged: false,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hashText(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function readBriefInput(): InputResult {
  let raw: unknown;
  try {
    raw = JSON.parse(sessionStorage.getItem('scopetwin-v1') ?? 'null');
  } catch {
    return { data: null, error: 'The saved ScopeTwin analysis is not valid JSON. Run the analysis again.' };
  }
  if (!isRecord(raw) || typeof raw.source !== 'string' || raw.source.trim().length < 20) {
    return { data: null, error: 'Analyze a customer request before opening Brief Studio.' };
  }
  const clarification = isRecord(raw.clarificationState) ? raw.clarificationState : null;
  const requirements = Array.isArray(clarification?.requirements)
    ? clarification.requirements
    : raw.baseReq;
  const ambiguity = Array.isArray(raw.ambiguousTerms) ? raw.ambiguousTerms : [];
  if (!Array.isArray(requirements) || requirements.length === 0) {
    return { data: null, error: 'Validated requirements are unavailable. Analyze the customer request again.' };
  }
  const data = briefGenerationRequestSchema.safeParse({
    source: raw.source,
    analysis: {
      requirements,
      ambiguousTerms: ambiguity,
    },
    clarificationHistory: Array.isArray(clarification?.history) ? clarification.history : [],
    dependencyGraph: clarification?.dependencyGraph ?? raw.dependencyGraph ?? raw.baseDependencyGraph ?? null,
    riskReadiness: clarification?.riskReadiness ?? raw.riskReadiness ?? raw.baseRiskReadiness ?? null,
    scopeTwins: Array.isArray(clarification?.scopeTwins) ? clarification.scopeTwins : raw.scopeTwins ?? [],
    selectedTwinId: typeof clarification?.selectedTwinId === 'string'
      ? clarification.selectedTwinId
      : typeof raw.selectedTwinId === 'string'
        ? raw.selectedTwinId
        : null,
    projectCategoryId: typeof raw.projectCategoryId === 'string'
      ? raw.projectCategoryId
      : 'general-websites',
  });
  return data.success
    ? { data: data.data, error: '' }
    : {
      data: null,
      error: 'The saved analysis does not match the brief schema. Re-run the request analysis and retry.',
    };
}

function readWorkspaceState(key: string, source: string): BriefWorkspaceState {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return emptyWorkspaceState;
    const parsed = briefWorkspaceStateSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || parsed.data.generatedBrief?.source !== source) return emptyWorkspaceState;
    return parsed.data;
  } catch {
    return emptyWorkspaceState;
  }
}

function storedSection(): (typeof briefSectionIds)[number] {
  try {
    const saved = sessionStorage.getItem('scopetwin-brief-section');
    return briefSectionIds.find((section) => section === saved) ?? 'project-overview';
  } catch {
    return 'project-overview';
  }
}

function storedHandoffTab(page: AppPage): HandoffTab {
  try {
    const saved = sessionStorage.getItem('scopetwin-brief-handoff-tab');
    return handoffTabs.find((tab) => tab.id === saved)?.id ??
      (page === 'handoff' ? 'developerPrompt' : 'projectBrief');
  } catch {
    return page === 'handoff' ? 'developerPrompt' : 'projectBrief';
  }
}

function itemStatusText(item: BriefItem): string {
  if (item.status === 'confirmed') return 'Confirmed';
  if (item.status === 'unresolved') return 'To be confirmed';
  if (item.status === 'hypothetical') return 'Hypothetical';
  if (item.status === 'risk') return 'Risk';
  if (item.status === 'manual-edit') {
    return `Manual edit${item.sourceStatus ? ` · original ${item.sourceStatus}` : ''}`;
  }
  return 'Working note';
}

function itemKey(section: BriefSection, item: BriefItem): string {
  return `${section.id}:${item.id}`;
}

function findBriefItem(
  brief: ProjectBrief,
  sectionId: BriefSection['id'],
  itemId: string,
): BriefItem | undefined {
  return brief.sections.find((section) => section.id === sectionId)?.items.find((item) => item.id === itemId);
}

function downloadFile(filename: string, mimeType: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sectionText(section: BriefSection): string {
  return section.items.map((item) => `[${itemStatusText(item)}] ${item.text}`).join(' ');
}

function changedSections(previous: ProjectBrief, current: ProjectBrief) {
  return current.sections.flatMap((section) => {
    const prior = previous.sections.find((candidate) => candidate.id === section.id);
    const before = prior ? sectionText(prior) : '';
    const after = sectionText(section);
    return before === after ? [] : [{ id: section.id, title: section.title, before, after }];
  });
}

function PhaseNinePortalRoot() {
  const [page, setPage] = useState<AppPage | null>(() => {
    const hash = window.location.hash.slice(1);
    return hash === 'brief' || hash === 'handoff' ? hash : null;
  });
  const [lightTheme, setLightTheme] = useState(() =>
    document.querySelector('#root > .app')?.classList.contains('light') ?? false,
  );

  useEffect(() => {
    const updatePage = () => {
      const hash = window.location.hash.slice(1);
      setPage(hash === 'brief' || hash === 'handoff' ? hash : null);
    };
    window.addEventListener('hashchange', updatePage);
    return () => window.removeEventListener('hashchange', updatePage);
  }, []);

  useEffect(() => {
    document.body.classList.toggle('phase-nine-active', page !== null);
    const appRoot = document.getElementById('root');
    if (appRoot) {
      if (page !== null) {
        appRoot.setAttribute('aria-hidden', 'true');
        appRoot.inert = true;
      } else {
        appRoot.removeAttribute('aria-hidden');
        appRoot.inert = false;
      }
    }
    return () => {
      document.body.classList.remove('phase-nine-active');
      appRoot?.removeAttribute('aria-hidden');
      if (appRoot) appRoot.inert = false;
    };
  }, [page]);

  useEffect(() => {
    const app = document.querySelector('#root > .app');
    if (!app) return;
    const observer = new MutationObserver(() => setLightTheme(app.classList.contains('light')));
    observer.observe(app, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  if (!page) return null;
  return (
    <div className={`app phase-nine-app ${lightTheme ? 'light' : ''}`}>
      <PhaseNineWorkspace key={page} page={page} />
    </div>
  );
}

function PhaseNineWorkspace({ page }: { page: AppPage }) {
  const inputResult = useMemo(() => readBriefInput(), [page]);
  const request = inputResult.data;
  const sourceKey = request ? hashText(request.source) : 'no-analysis';
  const workspaceKey = `scopetwin-brief-v1-${sourceKey}`;
  const inputKey = request ? hashText(JSON.stringify(request)) : null;
  const [state, setState] = useState<BriefWorkspaceState>(() =>
    request ? readWorkspaceState(workspaceKey, request.source) : emptyWorkspaceState,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const [sectionId, setSectionId] = useState<(typeof briefSectionIds)[number]>(storedSection);
  const [selectedItemId, setSelectedItemId] = useState('');
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [compareOpen, setCompareOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [handoffTab, setHandoffTab] = useState<HandoffTab>(() => storedHandoffTab(page));

  useEffect(() => {
    setState(request ? readWorkspaceState(workspaceKey, request.source) : emptyWorkspaceState);
    setError('');
    setDraftValues({});
    setPreviewOpen(false);
  }, [page, request?.source, workspaceKey]);

  useEffect(() => {
    if (!state.generatedBrief) return;
    try {
      sessionStorage.setItem(workspaceKey, JSON.stringify(state));
    } catch {
      setError('Brief edits could not be saved in this browser session. Export a copy to preserve them.');
    }
  }, [state, workspaceKey]);

  useEffect(() => {
    if (!request || !inputKey || (state.generationInputKey === inputKey && retry === 0)) return;
    let active = true;
    setLoading(true);
    setError('');
    void generateBrief(request).then((generated) => {
      if (!active) return;
      setState((current) => {
        const validIds = new Set(generated.deliverables.map((item) => item.id));
        return briefWorkspaceStateSchema.parse({
          generationInputKey: generated.inputFingerprint,
          generatedBrief: generated,
          previousVersion: current.generatedBrief,
          manualEdits: current.manualEdits,
          manualEditHistory: current.manualEditHistory,
          checkedDeliverableIds: current.checkedDeliverableIds.filter((id) => validIds.has(id)),
          approvedAt: null,
          blockersAcknowledged: false,
        });
      });
      setNotice('Brief generated from the latest validated analysis.');
    }).catch((caught: unknown) => {
      if (!active) return;
      setError(
        caught instanceof BriefApiError || caught instanceof Error
          ? caught.message
          : 'Brief generation failed. Please retry.',
      );
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [request, inputKey, retry]);

  const generatedBrief = state.generatedBrief;
  const isOutOfDate = Boolean(generatedBrief && inputKey && state.generationInputKey !== inputKey);
  const brief = useMemo(
    () => generatedBrief ? applyBriefManualEdits(generatedBrief, state.manualEdits) : null,
    [generatedBrief, state.manualEdits],
  );
  const currentSection = brief?.sections.find((section) => section.id === sectionId) ?? brief?.sections[0];
  const selectedItem = currentSection?.items.find((item) => item.id === selectedItemId) ?? currentSection?.items[0];
  const blockerSection = brief?.sections.find((section) => section.id === 'critical-blockers');
  const criticalBlockers = blockerSection?.items.filter((item) =>
    item.status === 'risk' || item.status === 'unresolved',
  ) ?? [];
  const handoff = brief
    ? createDeveloperHandoff(brief, state.checkedDeliverableIds)
    : null;
  const changes = state.previousVersion && generatedBrief
    ? changedSections(state.previousVersion, generatedBrief)
    : [];
  const manualConflictCount = brief?.sections.flatMap((section) => section.items)
    .filter((item) => item.conflict).length ?? 0;

  function updateState(update: (current: BriefWorkspaceState) => BriefWorkspaceState): void {
    setState((current) => briefWorkspaceStateSchema.parse(update(current)));
  }

  async function copyText(value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setNotice('Copied to clipboard.');
    } catch {
      setError('Clipboard access is unavailable. Select and copy the text manually.');
    }
  }

  function saveManualEdit(section: BriefSection, item: BriefItem, value: string): void {
    if (!generatedBrief || !value.trim()) return;
    const canonical = findBriefItem(generatedBrief, section.id, item.id);
    const text = value.trim();
    const previousEdit = state.manualEdits.find((edit) =>
      edit.sectionId === section.id && edit.itemId === item.id,
    );
    const currentText = item.text;
    const now = new Date().toISOString();
    const edits = state.manualEdits.filter((edit) =>
      !(edit.sectionId === section.id && edit.itemId === item.id),
    );
    if (canonical && text !== canonical.text) {
      edits.push({
        itemId: item.id,
        sectionId: section.id,
        baseText: canonical.text,
        text,
        baseStatus: canonical.status,
        references: canonical.references,
        updatedAt: now,
      });
    }
    const event: BriefManualEditEvent = {
      id: `edit-${hashText(`${section.id}:${item.id}:${now}`)}`,
      itemId: item.id,
      sectionId: section.id,
      before: previousEdit?.text ?? currentText,
      after: text,
      timestamp: now,
    };
    updateState((current) => ({
      ...current,
      manualEdits: edits,
      manualEditHistory: [...current.manualEditHistory, event].slice(-1000),
      approvedAt: null,
      blockersAcknowledged: false,
    }));
    setDraftValues((current) => ({ ...current, [itemKey(section, item)]: text }));
    setNotice('Manual edit saved separately from customer evidence.');
  }

  function resolveEdit(edit: BriefManualEdit, action: 'discard' | 'keep'): void {
    if (!generatedBrief) return;
    const canonical = findBriefItem(generatedBrief, edit.sectionId, edit.itemId);
    if (action === 'discard') {
      updateState((current) => ({
        ...current,
        manualEdits: current.manualEdits.filter((candidate) =>
          !(candidate.sectionId === edit.sectionId && candidate.itemId === edit.itemId),
        ),
        approvedAt: null,
      }));
      setDraftValues((current) => {
        const updated = { ...current };
        delete updated[`${edit.sectionId}:${edit.itemId}`];
        return updated;
      });
      return;
    }
    if (!canonical) return;
    const updated = { ...edit, baseText: canonical.text, baseStatus: canonical.status, references: canonical.references, updatedAt: new Date().toISOString() };
    updateState((current) => ({
      ...current,
      manualEdits: current.manualEdits.map((candidate) =>
        candidate.sectionId === edit.sectionId && candidate.itemId === edit.itemId ? updated : candidate,
      ),
      approvedAt: null,
      blockersAcknowledged: false,
    }));
  }

  function toggleDeliverable(id: string, checked: boolean): void {
    updateState((current) => ({
      ...current,
      checkedDeliverableIds: checked
        ? [...new Set([...current.checkedDeliverableIds, id])]
        : current.checkedDeliverableIds.filter((candidate) => candidate !== id),
      approvedAt: null,
    }));
  }

  function approveBrief(): void {
    if (isOutOfDate || loading || (criticalBlockers.length && !state.blockersAcknowledged)) return;
    updateState((current) => ({ ...current, approvedAt: new Date().toISOString() }));
    setNotice('Brief marked approved for internal handoff.');
  }

  function navigate(target: string): void {
    window.location.hash = target;
  }

  function rememberNavigation(key: string, value: string): void {
    try {
      sessionStorage.setItem(key, value);
    } catch {
      setError('Navigation preferences could not be saved in this browser session.');
    }
  }

  function exportFile(format: 'md' | 'txt' | 'json' | 'pdf'): void {
    if (!brief) return;
    if (format === 'pdf') {
      setPreviewOpen(true);
      window.setTimeout(() => window.print(), 150);
      return;
    }
    if (format === 'md') {
      downloadFile('scopetwin-project-brief.md', 'text/markdown;charset=utf-8', serializeBriefMarkdown(brief, state.checkedDeliverableIds));
    } else if (format === 'txt') {
      downloadFile('scopetwin-project-brief.txt', 'text/plain;charset=utf-8', serializeBriefText(brief, state.checkedDeliverableIds));
    } else {
      downloadFile('scopetwin-project-brief.json', 'application/json;charset=utf-8', serializeBriefReviewJson({
        brief,
        manualEdits: state.manualEdits,
        manualEditHistory: state.manualEditHistory,
        checkedDeliverableIds: state.checkedDeliverableIds,
        approvedAt: state.approvedAt,
        blockersAcknowledged: state.blockersAcknowledged,
      }));
    }
    setNotice(`${format.toUpperCase()} export downloaded.`);
  }

  function currentHandoffText(): string {
    if (!handoff) return '';
    return handoff[handoffTab];
  }

  if (!request) {
    return (
      <div className="phase-nine-backdrop" role="dialog" aria-modal="true" aria-label="Brief Studio">
        <div className="phase-nine-empty panel">
          <span className="eyebrow">PHASE 9 · BRIEF STUDIO</span>
          <h1>Validated analysis required</h1>
          <p>{inputResult.error}</p>
          <button className="primary" type="button" onClick={() => navigate('workspace')}>
            <ArrowLeft size={16} /> Return to analysis
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`phase-nine-backdrop ${previewOpen ? 'preview-open' : ''}`} role="dialog" aria-modal="true" aria-label={page === 'brief' ? 'Brief Studio' : 'Developer Handoff'}>
      <header className="phase-nine-topbar">
        <button className="secondary" type="button" onClick={() => navigate('clarify')}>
          <ArrowLeft size={16} /> Back to analysis
        </button>
        <div className="phase-nine-title">
          <span className="eyebrow">SCOPE TWIN · PHASE 9</span>
          <strong>{page === 'brief' ? 'Brief Studio' : 'Developer Handoff'}</strong>
        </div>
        <div className="phase-nine-top-actions">
          <span className="phase-nine-save-state" role="status">
            {loading ? <><RefreshCw size={14} className="phase-nine-spin" /> Updating brief</> : state.approvedAt ? <><Check size={14} /> Approved</> : 'Draft · review required'}
          </span>
          <button className="primary" type="button" onClick={() => navigate(page === 'brief' ? 'handoff' : 'brief')}>
            {page === 'brief' ? 'Developer handoff' : 'Review brief'} <ArrowRight size={16} />
          </button>
          <button className="iconbtn" type="button" onClick={() => navigate('clarify')} aria-label="Close brief workspace">
            <X size={18} />
          </button>
        </div>
      </header>

      <div className={`phase-nine-body ${page === 'handoff' ? 'handoff-only' : ''}`}>
        <nav className="phase-nine-navigation" aria-label="Brief document navigation">
          <span className="phase-nine-nav-label">DOCUMENT</span>
          {briefSectionIds.map((id) => {
            const section = brief?.sections.find((candidate) => candidate.id === id);
            const count = section?.items.length ?? 0;
            const unresolved = section?.items.filter((item) => item.status === 'unresolved').length ?? 0;
            return (
              <button
                type="button"
                key={id}
                className={`phase-nine-nav-item ${sectionId === id && page === 'brief' ? 'selected' : ''}`}
                onClick={() => {
                  setSectionId(id);
                  rememberNavigation('scopetwin-brief-section', id);
                  setSelectedItemId('');
                  if (page !== 'brief') navigate('brief');
                }}
              >
                <span>{briefSectionTitle(id)}</span>
                <small>{unresolved ? `${unresolved} open` : count}</small>
              </button>
            );
          })}
          <span className="phase-nine-nav-label phase-nine-nav-spacer">HANDOFF</span>
          {handoffTabs.map((tab) => (
            <button
              type="button"
              key={tab.id}
              className={`phase-nine-nav-item ${page === 'handoff' && handoffTab === tab.id ? 'selected' : ''}`}
              onClick={() => {
                setHandoffTab(tab.id);
                rememberNavigation('scopetwin-brief-handoff-tab', tab.id);
                if (page !== 'handoff') navigate('handoff');
              }}
            >
              <span>{tab.title}</span>
            </button>
          ))}
          <div className="phase-nine-nav-footer">
            <span>Deterministic draft</span>
            <small>No additional Gemini calls</small>
          </div>
        </nav>

        <main className="phase-nine-main">
          {error && (
            <div className="phase-nine-alert" role="alert">
              <ShieldAlert size={18} />
              <span>{error}</span>
              <button type="button" className="textbtn" onClick={() => setRetry((value) => value + 1)}>
                Retry
              </button>
            </div>
          )}
          {notice && <div className="phase-nine-notice" role="status">{notice}</div>}
          {isOutOfDate && (
            <div className="phase-nine-stale-warning" role="status">
              <ShieldAlert size={18} />
              <span>This draft predates the latest analysis or client answers. It is preserved for review but cannot be approved until regenerated.</span>
            </div>
          )}
          {loading && !brief && (
            <section className="phase-nine-loading panel">
              <RefreshCw size={22} className="phase-nine-spin" />
              <h2>Assembling a traceable brief</h2>
              <p>Validating requirements, client clarifications, risks and dependencies locally.</p>
            </section>
          )}
          {brief && (
            <>
              {page === 'brief' && (
                <BriefEditor
                  brief={brief}
                  generatedBrief={generatedBrief!}
                  section={currentSection!}
                  selectedItem={selectedItem}
                  draftValues={draftValues}
                  onDraftChange={(key, value) => setDraftValues((current) => ({ ...current, [key]: value }))}
                  onSaveEdit={saveManualEdit}
                  onSelectItem={setSelectedItemId}
                  onCopySection={() => currentSection && void copyText(serializeBriefSectionMarkdown(currentSection))}
                  onCopyBrief={() => void copyText(serializeBriefMarkdown(brief, state.checkedDeliverableIds))}
                  onExport={exportFile}
                  onRefresh={() => setRetry((value) => value + 1)}
                  loading={loading}
                  hasPrevious={Boolean(state.previousVersion)}
                  compareOpen={compareOpen}
                  onCompare={() => setCompareOpen((open) => !open)}
                  changes={changes}
                  onPreview={() => setPreviewOpen((open) => !open)}
                  previewOpen={previewOpen}
                  blockers={criticalBlockers}
                  acknowledged={state.blockersAcknowledged}
                  onAcknowledge={(checked) => updateState((current) => ({ ...current, blockersAcknowledged: checked }))}
                  approvedAt={state.approvedAt}
                  onApprove={approveBrief}
                  stale={isOutOfDate || loading}
                  manualConflictCount={manualConflictCount}
                  checkedIds={state.checkedDeliverableIds}
                  onToggleDeliverable={toggleDeliverable}
                  manualEdits={state.manualEdits}
                  onResolveEdit={resolveEdit}
                />
              )}
              {page === 'handoff' && handoff && (
                <HandoffWorkspace
                  brief={brief}
                  handoff={handoff}
                  activeTab={handoffTab}
                  checkedIds={state.checkedDeliverableIds}
                  onToggleDeliverable={toggleDeliverable}
                  onChangeTab={(tab) => {
                    setHandoffTab(tab);
                    rememberNavigation('scopetwin-brief-handoff-tab', tab);
                  }}
                  onCopy={() => void copyText(currentHandoffText())}
                />
              )}
            </>
          )}
        </main>

        {brief && page === 'brief' && (
          <aside className="phase-nine-inspector" aria-label="Brief intelligence inspector">
            <div className="phase-nine-inspector-header">
              <span className="eyebrow">INTELLIGENCE INSPECTOR</span>
              <h2>{selectedItem ? itemStatusText(selectedItem) : 'Review context'}</h2>
            </div>
            {selectedItem ? (
              <div className="phase-nine-inspector-content">
                <p className="phase-nine-inspector-text">{selectedItem.text}</p>
                {selectedItem.status === 'manual-edit' && (
                  <div className="phase-nine-provenance-note">
                    This wording was edited by a reviewer. It is not original customer evidence.
                  </div>
                )}
                {selectedItem.conflict && (
                  <div className="phase-nine-conflict">
                    <strong>Source changed after this edit</strong>
                    <p>The edit is preserved. Compare it with the latest generated wording below.</p>
                    <button className="textbtn" type="button" onClick={() => {
                      const edit = state.manualEdits.find((candidate) =>
                        candidate.sectionId === currentSection?.id && candidate.itemId === selectedItem.id,
                      );
                      if (edit) resolveEdit(edit, 'keep');
                    }}>Keep manual edit on latest brief</button>
                    <button className="textbtn" type="button" onClick={() => {
                      const edit = state.manualEdits.find((candidate) =>
                        candidate.sectionId === currentSection?.id && candidate.itemId === selectedItem.id,
                      );
                      if (edit) resolveEdit(edit, 'discard');
                    }}>Use generated wording</button>
                  </div>
                )}
                <h3>Evidence and provenance</h3>
                {selectedItem.references.length ? selectedItem.references.map((reference) => (
                  <blockquote className="phase-nine-evidence" key={reference.id}>
                    <span>{reference.label}</span>
                    <q>{reference.text}</q>
                    {reference.sourcePositions.length > 0 && (
                      <small>Source characters {reference.sourcePositions[0]!.start}–{reference.sourcePositions[0]!.end}</small>
                    )}
                    {reference.questionId && <small>Question: {reference.questionId}</small>}
                  </blockquote>
                )) : <p className="muted">No customer quotation or clarification is attached to this item.</p>}
                {selectedItem.requirementId && (
                  <small className="phase-nine-requirement-id">Requirement reference: {selectedItem.requirementId}</small>
                )}
              </div>
            ) : <p className="muted">Select a document item to inspect its evidence trail.</p>}
            <div className="phase-nine-inspector-blockers">
              <h3>Approval blockers</h3>
              {criticalBlockers.length ? criticalBlockers.map((item) => (
                <div key={item.id} className="phase-nine-blocker-line">
                  <ShieldAlert size={15} /> <span>{item.text}</span>
                </div>
              )) : <p>No unresolved critical blockers are currently identified.</p>}
            </div>
            {state.manualEditHistory.length > 0 && (
              <details className="phase-nine-edit-log">
                <summary>Manual edit history ({state.manualEditHistory.length})</summary>
                <ol>
                  {state.manualEditHistory.slice(-8).reverse().map((entry) => (
                    <li key={entry.id}>
                      <span>{entry.before} → {entry.after}</span>
                      <time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleString()}</time>
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </aside>
        )}
      </div>

      {previewOpen && brief && (
        <div className="phase-nine-preview" role="dialog" aria-modal="true" aria-label="Project brief preview">
          <div className="phase-nine-preview-toolbar">
            <strong>Document preview</strong>
            <button className="secondary" type="button" onClick={() => exportFile('pdf')}>
              <Printer size={16} /> Print / Save PDF
            </button>
            <button className="iconbtn" type="button" onClick={() => setPreviewOpen(false)} aria-label="Close preview"><X size={18} /></button>
          </div>
          <PrintableBrief brief={brief} checkedIds={state.checkedDeliverableIds} />
        </div>
      )}
    </div>
  );
}

type BriefEditorProps = {
  brief: ProjectBrief;
  generatedBrief: ProjectBrief;
  section: BriefSection;
  selectedItem?: BriefItem;
  onCopyBrief: () => void;
  draftValues: Record<string, string>;
  onDraftChange: (key: string, value: string) => void;
  onSaveEdit: (section: BriefSection, item: BriefItem, value: string) => void;
  onSelectItem: (id: string) => void;
  onCopySection: () => void;
  onExport: (format: 'md' | 'txt' | 'json' | 'pdf') => void;
  onRefresh: () => void;
  loading: boolean;
  hasPrevious: boolean;
  compareOpen: boolean;
  onCompare: () => void;
  changes: ReturnType<typeof changedSections>;
  onPreview: () => void;
  previewOpen: boolean;
  blockers: BriefItem[];
  acknowledged: boolean;
  onAcknowledge: (checked: boolean) => void;
  approvedAt: string | null;
  onApprove: () => void;
  stale: boolean;
  manualConflictCount: number;
  checkedIds: string[];
  onToggleDeliverable: (id: string, checked: boolean) => void;
  manualEdits: BriefManualEdit[];
  onResolveEdit: (edit: BriefManualEdit, action: 'discard' | 'keep') => void;
};

function BriefEditor(props: BriefEditorProps) {
  const {
    brief,
    generatedBrief,
    section,
    selectedItem,
    draftValues,
    onDraftChange,
    onSaveEdit,
    onSelectItem,
    onCopySection,
    onCopyBrief,
    onExport,
    onRefresh,
    loading,
    hasPrevious,
    compareOpen,
    onCompare,
    changes,
    onPreview,
    previewOpen,
    blockers,
    acknowledged,
    onAcknowledge,
    approvedAt,
    onApprove,
    stale,
    manualConflictCount,
    checkedIds,
    onToggleDeliverable,
  } = props;
  const progress = brief.deliverables.length
    ? Math.round((checkedIds.filter((id) => brief.deliverables.some((item) => item.id === id)).length / brief.deliverables.length) * 100)
    : 0;

  return (
    <div className="phase-nine-editor">
      <div className="phase-nine-editor-heading">
        <div>
          <span className="eyebrow">REVIEWABLE PROJECT DOCUMENT</span>
          <h1>{section.title}</h1>
          <p>{section.description || 'Generated only from validated requirements and explicit client clarifications.'}</p>
        </div>
        <div className="phase-nine-doc-actions">
          <button className="secondary" type="button" onClick={onCopySection}><Clipboard size={15} /> Copy section</button>
          <button className="secondary" type="button" onClick={onPreview}><FileText size={15} /> {previewOpen ? 'Close preview' : 'Preview'}</button>
          <button className="secondary" type="button" disabled={loading} onClick={onRefresh}><RefreshCw size={15} /> Regenerate</button>
        </div>
      </div>
      <div className="phase-nine-exportbar" aria-label="Export project brief">
        <span>Export</span>
        <button type="button" onClick={() => onExport('md')}>Markdown</button>
        <button type="button" onClick={() => onExport('txt')}>TXT</button>
        <button type="button" onClick={() => onExport('json')}>JSON</button>
        <button type="button" onClick={() => onExport('pdf')}><Printer size={14} /> PDF</button>
        <button type="button" className="phase-nine-compare-button" disabled={!hasPrevious} onClick={onCompare}>
          {compareOpen ? 'Hide changes' : 'Compare versions'}
        </button>
      </div>

      {compareOpen && (
        <section className="phase-nine-comparison panel" aria-label="Brief version comparison">
          <div className="between">
            <div><span className="eyebrow">BEFORE / AFTER</span><h2>Generated brief changes</h2></div>
            <span>{changes.length} updated section{changes.length === 1 ? '' : 's'}</span>
          </div>
          {changes.length ? changes.map((change) => (
            <details key={change.id} className="phase-nine-diff">
              <summary>{change.title}</summary>
              <div><span>Before</span><p>{change.before || 'Section was not present.'}</p></div>
              <div><span>After</span><p>{change.after}</p></div>
            </details>
          )) : <p>No generated section changes since the previous version.</p>}
          {manualConflictCount > 0 && <p className="phase-nine-warning">{manualConflictCount} manual edit(s) were preserved and need review against the new wording.</p>}
        </section>
      )}

      <section className="phase-nine-document-section panel">
        <div className="between">
          <div>
            <span className="eyebrow">DRAFT BRIEF · {brief.generatedAt.slice(0, 10)}</span>
            <h2>{brief.title}</h2>
          </div>
          <button className="textbtn" type="button" onClick={onCopyBrief}>Copy full brief</button>
        </div>
        {section.items.map((item) => {
          const editKey = itemKey(section, item);
          const value = draftValues[editKey] ?? item.text;
          const canonical = findBriefItem(generatedBrief, section.id, item.id);
          const edited = item.status === 'manual-edit';
          const deliverable = brief.deliverables.find((candidate) => candidate.requirementId === item.requirementId);
          return (
            <article
              key={item.id}
              className={`phase-nine-item status-${item.status} ${selectedItem?.id === item.id ? 'selected' : ''} ${item.conflict ? 'has-conflict' : ''}`}
              onClick={() => onSelectItem(item.id)}
            >
              <div className="phase-nine-item-heading">
                <span className={`phase-nine-status status-${item.status}`}>{itemStatusText(item)}</span>
                {item.requirementId && <code>{item.requirementId}</code>}
              </div>
              <label className="sr-only" htmlFor={`brief-item-${editKey}`}>Edit {section.title} item</label>
              <textarea
                id={`brief-item-${editKey}`}
                maxLength={8000}
                rows={Math.min(5, Math.max(2, Math.ceil(value.length / 90)))}
                value={value}
                onChange={(event) => onDraftChange(editKey, event.target.value)}
                aria-describedby={`brief-provenance-${editKey}`}
              />
              <div id={`brief-provenance-${editKey}`} className="phase-nine-item-provenance">
                {edited ? 'Reviewer-authored edit · not customer evidence' : item.status === 'confirmed' ? 'Grounded in customer evidence' : item.status === 'hypothetical' ? 'Proposed only · not approved by the client' : item.status === 'unresolved' ? 'Unresolved · do not treat as confirmed scope' : item.status === 'risk' ? 'Rule-based risk from readiness analysis' : 'Working note'}
              </div>
              {item.references.length > 0 && (
                <details className="phase-nine-inline-evidence">
                  <summary>{item.references.length} evidence reference{item.references.length === 1 ? '' : 's'}</summary>
                  {item.references.map((reference) => (
                    <blockquote key={reference.id}>
                      <span>{reference.label}</span>
                      <q>{reference.text}</q>
                    </blockquote>
                  ))}
                </details>
              )}
              {item.conflict && (
                <div className="phase-nine-warning" role="status">
                  Latest generated wording: {canonical ? `${itemStatusText(canonical)} · ${canonical.text}` : 'This item is no longer generated from confirmed requirements.'}
                </div>
              )}
              {deliverable && (
                <label className="phase-nine-deliverable-check">
                  <input
                    type="checkbox"
                    checked={checkedIds.includes(deliverable.id)}
                    onChange={(event) => onToggleDeliverable(deliverable.id, event.target.checked)}
                  />
                  <span>{checkedIds.includes(deliverable.id) ? 'Completed' : 'Mark deliverable complete'}</span>
                </label>
              )}
              <div className="phase-nine-edit-actions">
                <button className="secondary" type="button" disabled={!value.trim()} onClick={() => onSaveEdit(section, item, value)}>
                  Save manual edit
                </button>
                {edited && (
                  <button className="textbtn" type="button" onClick={() => {
                    const edit = props.manualEdits.find((candidate) =>
                      candidate.sectionId === section.id && candidate.itemId === item.id,
                    );
                    if (edit) props.onResolveEdit(edit, 'discard');
                  }}>Restore generated text</button>
                )}
                {canonical && value === canonical.text && edited && (
                  <span className="phase-nine-inline-note">Generated text restored</span>
                )}
              </div>
            </article>
          );
        })}
        {section.id === 'deliverables' && brief.deliverables.length > 0 && (
          <div className="phase-nine-checklist-progress">
            <div className="between"><strong>Deliverables complete</strong><span>{progress}%</span></div>
            <div className="phase-nine-progress"><i style={{ width: `${progress}%` }} /></div>
          </div>
        )}
      </section>

      {section.id === 'critical-blockers' && blockers.length > 0 && (
        <section className="phase-nine-approval panel">
          <div className="phase-nine-blocker-alert">
            <ShieldAlert size={20} />
            <div><strong>Review critical blockers before approval</strong><span>{blockers.length} item(s) require explicit acknowledgement.</span></div>
          </div>
          <label className="phase-nine-acknowledge">
            <input type="checkbox" checked={acknowledged} onChange={(event) => onAcknowledge(event.target.checked)} />
            I reviewed the listed blockers; this approval does not mark them as resolved.
          </label>
          <button className="primary" type="button" disabled={!acknowledged || stale} onClick={onApprove}>
            {approvedAt ? 'Approved · update approval' : 'Approve reviewed brief'} <Check size={16} />
          </button>
        </section>
      )}
      {section.id !== 'critical-blockers' && (
        <section className="phase-nine-approval panel">
          {blockers.length > 0 ? (
            <>
              <div className="phase-nine-blocker-alert">
                <ShieldAlert size={20} />
                <div><strong>{blockers.length} critical blocker(s) remain</strong><span>Review the Critical blockers section before final approval.</span></div>
              </div>
              <label className="phase-nine-acknowledge">
                <input type="checkbox" checked={acknowledged} onChange={(event) => onAcknowledge(event.target.checked)} />
                I reviewed the blockers; approval does not resolve them.
              </label>
            </>
          ) : <p>No unresolved critical blockers are currently identified.</p>}
          <button className="primary" type="button" disabled={stale || Boolean(blockers.length && !acknowledged)} onClick={onApprove}>
            {approvedAt ? 'Approved · update approval' : 'Approve reviewed brief'} <Check size={16} />
          </button>
          {approvedAt && <small>Approved internally on {new Date(approvedAt).toLocaleString()}.</small>}
        </section>
      )}
    </div>
  );
}

function HandoffWorkspace({
  brief,
  handoff,
  activeTab,
  checkedIds,
  onToggleDeliverable,
  onChangeTab,
  onCopy,
}: {
  brief: ProjectBrief;
  handoff: ReturnType<typeof createDeveloperHandoff>;
  activeTab: HandoffTab;
  checkedIds: string[];
  onToggleDeliverable: (id: string, checked: boolean) => void;
  onChangeTab: (tab: HandoffTab) => void;
  onCopy: () => void;
}) {
  const content = handoff[activeTab];
  return (
    <div className="phase-nine-handoff">
      <div className="phase-nine-editor-heading">
        <div>
          <span className="eyebrow">DEVELOPER HANDOFF · REVIEWED DOCUMENT</span>
          <h1>Handoff workspace</h1>
          <p>Prepare a traceable brief and implementation prompt. ScopeTwin does not build the customer application.</p>
        </div>
        <button className="secondary" type="button" onClick={onCopy}><Clipboard size={15} /> Copy this tab</button>
      </div>
      <div className="phase-nine-handoff-tabs" role="tablist" aria-label="Developer handoff sections">
        {handoffTabs.map((tab) => (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={activeTab === tab.id ? 'selected' : ''}
            key={tab.id}
            onClick={() => onChangeTab(tab.id)}
          >
            {tab.title}
          </button>
        ))}
      </div>
      <section className="phase-nine-handoff-content panel" role="tabpanel">
        <div className="between">
          <h2>{handoffTabs.find((tab) => tab.id === activeTab)?.title}</h2>
          {activeTab === 'developerPrompt' && (
            <span className="phase-nine-prompt-safety">Handoff prompt only · no application generation</span>
          )}
        </div>
        {activeTab === 'deliverables' ? (
          <div className="phase-nine-handoff-checklist">
            {brief.deliverables.length ? brief.deliverables.map((item) => (
              <label key={item.id} className="phase-nine-deliverable-check">
                <input
                  type="checkbox"
                  checked={checkedIds.includes(item.id)}
                  onChange={(event) => onToggleDeliverable(item.id, event.target.checked)}
                />
                <span>{item.text}{item.status === 'manual-edit' && <small className="phase-nine-manual-badge">Manual edit · not customer evidence</small>}</span>
                <small>{item.requirementId}</small>
              </label>
            )) : <p className="muted">To be confirmed — no confirmed deliverables can be handed to development yet.</p>}
          </div>
        ) : (
          <pre className={activeTab === 'developerPrompt' ? 'phase-nine-prompt' : 'phase-nine-handoff-pre'}>
            {content}
          </pre>
        )}
        {activeTab === 'developerPrompt' && (
          <div className="phase-nine-prompt-note">
            The prompt preserves source and clarification references and explicitly excludes hypothetical scope.
          </div>
        )}
      </section>
      <div className="phase-nine-handoff-footer">
        <div><span className="eyebrow">TRACEABILITY</span><strong>{brief.deliverables.length} confirmed deliverable(s)</strong></div>
        <p>Unresolved decisions remain visible and are not converted into development tasks.</p>
      </div>
    </div>
  );
}

function PrintableBrief({ brief, checkedIds }: { brief: ProjectBrief; checkedIds: string[] }) {
  return (
    <article className="phase-nine-print-document">
      <header>
        <small>SCOPE TWIN · REVIEW DRAFT</small>
        <h1>{brief.title}</h1>
        <p>Generated {new Date(brief.generatedAt).toLocaleString()}</p>
      </header>
      {brief.sections.map((section) => (
        <section key={section.id}>
          <h2>{section.title}</h2>
          {section.description && <p className="phase-nine-print-description">{section.description}</p>}
          <ul>
            {section.items.map((item) => (
              <li key={item.id}>
                <strong>{item.text}</strong>
                <span>{itemStatusText(item)}</span>
                {item.references.map((reference) => (
                  <blockquote key={reference.id}>
                    {reference.label}: “{reference.text}”
                  </blockquote>
                ))}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section>
        <h2>Deliverables checklist</h2>
        <ul>
          {brief.deliverables.length
            ? brief.deliverables.map((item) => (
              <li key={item.id}>{checkedIds.includes(item.id) ? '☑' : '☐'} {item.text}{item.status === 'manual-edit' ? ' [Manual edit · reviewer-authored]' : ''}</li>
            ))
            : <li>To be confirmed</li>}
        </ul>
      </section>
      <footer>Readiness is a completeness measure, not a prediction of project success. Manual edits are reviewer-authored and are not customer evidence.</footer>
    </article>
  );
}

export function mountPhaseNinePortal(container: HTMLElement): Root {
  const root = createRoot(container);
  root.render(<PhaseNinePortalRoot />);
  return root;
}

