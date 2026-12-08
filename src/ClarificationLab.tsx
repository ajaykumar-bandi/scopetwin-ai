import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Clipboard, RefreshCw, SkipForward } from 'lucide-react';
import type { ValidatedAnalysisResponse } from '../shared/analysis';
import type { DependencyGraph } from '../shared/dependency-graph';
import type { RiskReadinessResult } from '../shared/risk-readiness';
import type { ScopeTwin } from '../shared/scope-twins';
import type {
  ClarificationAnswerState,
  ClarificationHistoryEntry,
  ClarificationQuestion,
  ClarificationResponse,
} from '../shared/clarification';
import { submitClarification, ClarificationApiError } from './clarification-api';
import './clarification-lab.css';

type Props = {
  source: string;
  requirements: ValidatedAnalysisResponse['requirements'];
  ambiguousTerms: ValidatedAnalysisResponse['ambiguousTerms'];
  scopeTwins: ScopeTwin[];
  dependencyGraph: DependencyGraph;
  projectCategoryId: string;
  initialReadiness: RiskReadinessResult;
  initialResult: ClarificationResponse | null;
  onUpdated: (result: ClarificationResponse) => void;
};

const circumference = 2 * Math.PI * 44;
const priorityFilters = ['All', 'Critical', 'High', 'Medium', 'Low'] as const;

function priorityClass(priority: string): string {
  return `risk-${priority.toLowerCase()}`;
}

function answerStateLabel(status: ClarificationQuestion['status']): string {
  if (status === 'answered') return 'Answered';
  if (status === 'skipped') return 'Skipped';
  if (status === 'needs-follow-up') return 'Needs follow-up';
  return 'Not answered';
}

export function ClarificationLab({
  source,
  requirements,
  ambiguousTerms,
  scopeTwins,
  dependencyGraph,
  projectCategoryId,
  initialReadiness,
  initialResult,
  onUpdated,
}: Props) {
  const [result, setResult] = useState<ClarificationResponse | null>(initialResult);
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<(typeof priorityFilters)[number]>('All');
  const [expandedId, setExpandedId] = useState('');
  const [busyId, setBusyId] = useState('');
  const [loading, setLoading] = useState(!initialResult);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [copied, setCopied] = useState(false);

  const requestBase = useMemo(
    () => ({
      source,
      requirements,
      ambiguousTerms,
      scopeTwins,
      dependencyGraph,
      projectCategoryId,
    }),
    [source, requirements, ambiguousTerms, scopeTwins, dependencyGraph, projectCategoryId],
  );

  function applyResult(next: ClarificationResponse) {
    setResult(next);
    onUpdated(next);
    setError('');
  }

  async function sendUpdate(
    questionId: string | undefined,
    action: 'answer' | 'skip' | 'revisit' | undefined,
    value?: string,
  ) {
    if (busyId) return;
    setBusyId(questionId ?? 'initial');
    setLoading(!result);
    setError('');
    setSuccess('');
    try {
      const next = await submitClarification({
        ...requestBase,
        answers: result?.answers ?? initialResult?.answers ?? {},
        history: result?.history ?? initialResult?.history ?? [],
        ...(questionId && action ? { update: { questionId, action, value } } : {}),
      });
      applyResult(next);
      if (action === 'skip' && questionId) {
        setDraftValues((current) => {
          const updated = { ...current };
          delete updated[questionId];
          return updated;
        });
      }
      if (action === 'answer') setSuccess('Answer checked and project readiness updated.');
      if (action === 'skip') setSuccess('Question skipped. It remains unresolved.');
      if (action === 'revisit') setSuccess('Question reopened. Previous answers remain in history.');
    } catch (caught) {
      setError(
        caught instanceof ClarificationApiError || caught instanceof Error
          ? caught.message
          : 'Clarification could not be saved. Please retry.',
      );
    } finally {
      setLoading(false);
      setBusyId('');
    }
  }

  useEffect(() => {
    if (initialResult) {
      setResult(initialResult);
      setLoading(false);
      return;
    }
    void sendUpdate(undefined, undefined);
  }, [requestBase, initialResult]);

  useEffect(() => {
    if (!expandedId && result?.questions.length) {
      setExpandedId(result.questions.find((question) => question.status !== 'answered')?.id ?? result.questions[0]!.id);
    }
  }, [result, expandedId]);

  const questions = result?.questions ?? [];
  const shownQuestions = filter === 'All'
    ? questions
    : questions.filter((question) => question.priority === filter);
  const answeredCount = questions.filter((question) => question.status === 'answered').length;
  const skippedCount = questions.filter((question) => question.status === 'skipped').length;
  const progress = questions.length ? Math.round((answeredCount / questions.length) * 100) : 0;
  const readiness = result?.riskReadiness ?? initialReadiness;
  const delta = readiness.overallScore - initialReadiness.overallScore;
  const ringOffset = circumference * (1 - readiness.overallScore / 100);

  async function copyQuestions() {
    const text = formatQuestions();
    try {
      await navigator.clipboard.writeText(text || 'No clarification questions are available.');
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Clipboard access is unavailable. Select and copy the questions manually.');
    }
  }

  function formatQuestions(): string {
    return questions
      .slice()
      .sort((left, right) => ['Critical', 'High', 'Medium', 'Low'].indexOf(left.priority) - ['Critical', 'High', 'Medium', 'Low'].indexOf(right.priority))
      .map((question, index) => `${index + 1}. [${question.priority}] ${question.prompt}`)
      .join('\n');
  }

  async function shareQuestions() {
    const text = formatQuestions() || 'No clarification questions are available.';
    if (typeof navigator.share !== 'function') {
      await copyQuestions();
      return;
    }
    try {
      await navigator.share({ title: 'ScopeTwin client questions', text });
      setSuccess('Prioritized client questions shared.');
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === 'AbortError') return;
      setError('The questions could not be shared. Copy the list instead.');
    }
  }

  function renderInput(question: ClarificationQuestion) {
    const value = draftValues[question.id] ?? question.answer ?? '';
    if (question.inputType === 'multiple-choice' || question.inputType === 'yes-no') {
      return (
        <fieldset className="clarification-options">
          <legend className="sr-only">{question.prompt}</legend>
          {question.options.map((option) => (
            <label key={option} className={value === option ? 'chosen' : ''}>
              <input
                type="radio"
                name={question.id}
                value={option}
                checked={value === option}
                onChange={() => setDraftValues((current) => ({ ...current, [question.id]: option }))}
              />
              <span>{option}</span>
            </label>
          ))}
        </fieldset>
      );
    }
    if (question.inputType === 'text') {
      return (
        <textarea
          rows={3}
          value={value}
          onChange={(event) => setDraftValues((current) => ({ ...current, [question.id]: event.target.value }))}
          aria-label={question.prompt}
          placeholder="Enter the client’s specific answer…"
        />
      );
    }
    return (
      <label className="clarification-field">
        <span>{question.inputType === 'numeric' ? 'Amount' : 'Date'}</span>
        <input
          type={question.inputType === 'numeric' ? 'number' : 'date'}
          min={question.inputType === 'numeric' ? '0' : undefined}
          step={question.inputType === 'numeric' ? 'any' : undefined}
          value={value}
          onChange={(event) => setDraftValues((current) => ({ ...current, [question.id]: event.target.value }))}
          aria-label={question.prompt}
        />
      </label>
    );
  }

  return (
    <div className="clarification-workspace">
      <header className="clarification-heading">
        <div>
          <span className="eyebrow">CLIENT DECISION WORKSPACE</span>
          <h1>Clarification Lab</h1>
          <p>Resolve open decisions with the client. Skipped and suggested items stay unconfirmed.</p>
        </div>
        <div className="clarification-share-actions">
          <button className="secondary" type="button" onClick={copyQuestions} disabled={!questions.length}>
            <Clipboard size={16} /> {copied ? 'Copied' : 'Copy questions'}
          </button>
          <button className="textbtn" type="button" onClick={shareQuestions} disabled={!questions.length}>
            Share
          </button>
        </div>
      </header>

      <div className="clarification-progress">
        <div className="between">
          <strong>{answeredCount} of {questions.length} decisions answered</strong>
          <span>{progress}% complete · {skippedCount} skipped</span>
        </div>
        <div
          className="clarification-progress-track"
          role="progressbar"
          aria-label="Clarification progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
        >
          <i style={{ width: `${progress}%` }} />
        </div>
      </div>

      {error && <div className="clarification-alert error" role="alert">{error}</div>}
      {success && <div className="clarification-alert success" role="status">{success}</div>}

      <div className="clarification-split">
        <section className="clarification-question-pane" aria-label="Client clarification questions">
          <div className="clarification-toolbar">
            <div className="clarification-filters" role="group" aria-label="Filter by priority">
              {priorityFilters.map((priority) => (
                <button
                  type="button"
                  key={priority}
                  className={filter === priority ? 'selected' : ''}
                  aria-pressed={filter === priority}
                  onClick={() => setFilter(priority)}
                >
                  {priority}
                </button>
              ))}
            </div>
            {loading && <span className="clarification-loading"><RefreshCw size={14} /> Loading questions…</span>}
          </div>

          {!loading && !error && questions.length === 0 && (
            <div className="clarification-empty">
              <Check size={22} />
              <h2>No open decisions</h2>
              <p>There are no unresolved clarification questions for this analysis.</p>
            </div>
          )}

          {error && !questions.length && (
            <div className="clarification-empty">
              <p>Could not load client questions.</p>
              <button className="secondary" type="button" onClick={() => void sendUpdate(undefined, undefined)}>
                Retry
              </button>
            </div>
          )}

          {shownQuestions.map((question, index) => {
            const expanded = expandedId === question.id;
            const currentValue = draftValues[question.id] ?? question.answer ?? '';
            return (
              <article
                className={`clarification-question status-${question.status} ${expanded ? 'expanded' : ''}`}
                key={question.id}
              >
                <button
                  className="clarification-question-toggle"
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => {
                    if (!expanded && question.status !== 'pending') void sendUpdate(question.id, 'revisit');
                    setExpandedId(expanded ? '' : question.id);
                  }}
                >
                  <span className={`risk-badge ${priorityClass(question.priority)}`}>{question.priority}</span>
                  <span className="clarification-question-title">
                    <strong>{String(index + 1).padStart(2, '0')} · {question.prompt}</strong>
                    <small>{answerStateLabel(question.status)}</small>
                  </span>
                  {expanded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
                </button>
                {expanded && (
                  <div className="clarification-question-body">
                    {question.context && <p className="clarification-context">{question.context}</p>}
                    {question.sourceEvidence.length > 0 && (
                      <blockquote>
                        <span>Original request evidence</span>
                        {question.sourceEvidence.map((quote) => <q key={quote}>{quote}</q>)}
                      </blockquote>
                    )}
                    {question.id === 'scope-twin-selection' && (
                      <p className="clarification-caution">
                        A selection records preference only. Features and assumptions in a Scope Twin remain hypothetical until separately confirmed.
                      </p>
                    )}
                    {renderInput(question)}
                    {question.followUp && (
                      <div className="clarification-follow-up" role="status">
                        <strong>Follow-up needed</strong>
                        <p>{question.followUp}</p>
                        {question.conflictNotes.map((note) => <small key={note}>{note}</small>)}
                      </div>
                    )}
                    {question.status === 'answered' && question.answer && (
                      <div className="clarification-answer-proof">
                        <Check size={15} />
                        <span>Client clarification recorded</span>
                        {question.answerId && <code>{question.answerId}</code>}
                      </div>
                    )}
                    <div className="clarification-actions">
                      <button
                        className="primary"
                        type="button"
                        disabled={Boolean(busyId) || !currentValue.trim()}
                        onClick={() => void sendUpdate(question.id, 'answer', currentValue)}
                      >
                        {busyId === question.id ? 'Checking…' : question.status === 'answered' ? 'Save edit' : 'Save client answer'}
                        <Check size={15} />
                      </button>
                      <button
                        className="textbtn"
                        type="button"
                        disabled={Boolean(busyId)}
                        onClick={() => void sendUpdate(question.id, 'skip')}
                      >
                        <SkipForward size={15} /> Skip for now
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </section>

        <aside className="clarification-readiness" aria-label="Live project readiness">
          <section className="panel clarification-readiness-panel">
            <div className="clarification-readiness-title">
              <div>
                <span className="eyebrow">LIVE PROJECT READINESS</span>
                <h2>Before and after</h2>
              </div>
              <span className="clarification-category">{readiness.projectCategoryName}</span>
            </div>
            <div className="clarification-gauge-row">
              <div className="clarification-gauge">
                <svg viewBox="0 0 112 112" role="img" aria-label={`${readiness.overallScore}% current readiness`}>
                  <circle cx="56" cy="56" r="44" className="clarification-gauge-track" />
                  <circle
                    cx="56"
                    cy="56"
                    r="44"
                    className="clarification-gauge-value"
                    strokeDasharray={circumference}
                    strokeDashoffset={ringOffset}
                  />
                  <text x="56" y="54" textAnchor="middle" className="clarification-gauge-number">{readiness.overallScore}%</text>
                  <text x="56" y="70" textAnchor="middle" className="clarification-gauge-caption">READINESS</text>
                </svg>
                <span>{readiness.readinessLabel}</span>
              </div>
              <div className="clarification-score-compare">
                <div><span>Before</span><strong>{initialReadiness.overallScore}%</strong></div>
                <div><span>Now</span><strong>{readiness.overallScore}%</strong></div>
                <div className={delta > 0 ? 'improved' : delta < 0 ? 'declined' : ''}>
                  <span>Change</span><strong>{delta > 0 ? '+' : ''}{delta} pts</strong>
                </div>
              </div>
            </div>
            <p className="clarification-disclaimer">Completeness of confirmed decisions—not a prediction of project success.</p>
          </section>

          <section className="panel clarification-dimension-panel">
            <div className="between">
              <h3>Decision coverage</h3>
              <span>{readiness.confirmedCount} confirmed</span>
            </div>
            {readiness.dimensions.map((dimension) => (
              <div className="clarification-dimension" key={dimension.id}>
                <div className="between">
                  <strong>{dimension.label}</strong>
                  <span>{dimension.applicable ? `${dimension.score}%` : 'N/A'}</span>
                </div>
                <div className="clarification-dimension-track">
                  <i style={{ width: `${dimension.applicable ? dimension.score : 0}%` }} />
                </div>
              </div>
            ))}
          </section>

          <details className="panel clarification-history">
            <summary>Clarification history ({result?.history.length ?? 0})</summary>
            {result?.history.length ? (
              <ol>
                {result.history.slice().reverse().map((entry: ClarificationHistoryEntry) => {
                  const question = questions.find((item) => item.id === entry.questionId);
                  return (
                    <li key={entry.id}>
                      <strong>{entry.action}</strong>
                      <span>{question?.prompt ?? entry.questionId}</span>
                      {entry.value && <q>{entry.value}</q>}
                      <time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleString()}</time>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p>No answers or skips have been recorded yet.</p>
            )}
          </details>
        </aside>
      </div>
    </div>
  );
}
