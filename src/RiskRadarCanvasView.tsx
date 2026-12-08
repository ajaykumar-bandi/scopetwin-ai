import { useMemo, useState } from 'react';
import {
  recalculateRiskReadiness,
  simulateRiskReadiness,
  type ReadinessDimensionId,
  type ReadinessScenario,
  type ReadinessScenarioStatus,
  type RiskReadinessResult,
} from '../shared/risk-readiness';
import type { DependencyGraph } from '../shared/dependency-graph';
import './risk-readiness.css';

export type Props = {
  result: RiskReadinessResult;
  answers: Record<string, string>;
  graph: DependencyGraph | null;
  source: string;
  onResolve: () => void;
};

const circumference = 2 * Math.PI * 43;
const scenarioStatuses: ReadinessScenarioStatus[] = ['Confirmed', 'Unclear', 'Missing'];

export function RiskRadarCanvas({ result, answers, graph, source, onResolve }: Props) {
  const [scenario, setScenario] = useState<ReadinessScenario>({});
  const readiness = useMemo(
    () => recalculateRiskReadiness(result, answers, graph, source),
    [result, answers, graph, source],
  );
  const simulation = useMemo(
    () => simulateRiskReadiness(readiness, scenario),
    [readiness, scenario],
  );
  const offset = circumference * (1 - readiness.overallScore / 100);
  const riskCounts = readiness.risks.reduce<Record<string, number>>((counts, risk) => {
    counts[risk.level] = (counts[risk.level] ?? 0) + 1;
    return counts;
  }, {});

  function updateScenario(dimensionId: ReadinessDimensionId, value: string) {
    setScenario((current) => {
      const next = { ...current };
      const status = scenarioStatuses.find((candidate) => candidate === value);
      if (!status) {
        delete next[dimensionId];
      } else {
        next[dimensionId] = status;
      }
      return next;
    });
  }

  return (
    <div className="risk-radar-layout">
      <section className="panel radar-summary">
        <div className="radar-summary-copy">
          <span className="eyebrow">SCOPE TWIN INTELLIGENCE</span>
          <h2>Risk Radar</h2>
          <strong className="readiness-score">{readiness.overallScore}%</strong>
          <span className={`readiness-label readiness-${readiness.readinessLabel.toLowerCase().replace(/\s+/g, '-')}`}>
            {readiness.readinessLabel}
          </span>
          <p>Requirement completeness measure—not a prediction of project success.</p>
        </div>
        <svg className="readiness-ring" viewBox="0 0 110 110" role="img" aria-label={`${readiness.overallScore}% readiness`}>
          <circle cx="55" cy="55" r="43" className="readiness-track" />
          <circle
            cx="55"
            cy="55"
            r="43"
            className="readiness-progress"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
          />
          <text x="55" y="52" textAnchor="middle" className="readiness-ring-value">
            {readiness.overallScore}%
          </text>
          <text x="55" y="68" textAnchor="middle" className="readiness-ring-label">
            READINESS
          </text>
        </svg>
      </section>

      <section className="panel risk-heatmap-panel" aria-label="Rule-based risk distribution">
        <div className="between">
          <div>
            <h3>Risk distribution</h3>
            <p className="muted">Actual rule-based risks from validated requirements and dependency impact.</p>
          </div>
          <button type="button" className="textbtn" onClick={onResolve}>
            Review decisions
          </button>
        </div>
        <div className="risk-distribution" role="group" aria-label="Risk counts by severity">
          {(['Critical', 'High', 'Medium', 'Low'] as const).map((level) => (
            <div className={`risk-distribution-item risk-${level.toLowerCase()}`} key={level}>
              <span>{level}</span>
              <strong>{riskCounts[level] ?? 0}</strong>
            </div>
          ))}
        </div>
        <div className="risk-heatmap" role="group" aria-label="Risk by readiness category">
          {readiness.dimensions.map((dimension) => {
            const risk = readiness.risks.find((item) => item.dimensionId === dimension.id);
            return (
              <div
                role="group"
                key={dimension.id}
                className={`risk-heatmap-cell ${risk ? `risk-${risk.level.toLowerCase()}` : 'risk-none'}`}
                aria-label={`${dimension.label}: ${risk?.level ?? (dimension.applicable ? 'No flagged risk' : 'Not applicable')}.`}
              >
                <span>{dimension.label}</span>
                <strong>{risk?.level ?? (dimension.applicable ? 'No flagged risk' : 'Not applicable')}</strong>
              </div>
            );
          })}
        </div>
        {readiness.risks.some((risk) => risk.level === 'Critical') && (
          <div className="critical-blocker-summary" role="status">
            <span className="risk-badge risk-critical">Critical blockers</span>
            <strong>{readiness.risks.filter((risk) => risk.level === 'Critical').length}</strong>
            <span>require client review before committing scope.</span>
          </div>
        )}
      </section>

      <section className="panel readiness-simulator" aria-labelledby="readiness-simulator-title">
        <div className="between">
          <div>
            <span className="eyebrow">WHAT-IF · SIMULATION ONLY</span>
            <h3 id="readiness-simulator-title">Explore a hypothetical change</h3>
            <p className="muted">
              Simulated scores use the same category weights, but never update validated readiness or client answers.
            </p>
          </div>
          <button
            type="button"
            className="textbtn"
            onClick={() => setScenario({})}
            disabled={Object.keys(scenario).length === 0}
          >
            Reset simulation
          </button>
        </div>
        <div className="readiness-simulation-scores" aria-live="polite">
          <div>
            <span>Validated readiness</span>
            <strong>{readiness.overallScore}%</strong>
          </div>
          <span aria-hidden="true">→</span>
          <div className="simulated-score">
            <span>Simulated readiness</span>
            <strong>{simulation.simulatedScore}%</strong>
          </div>
          <span className={simulation.delta > 0 ? 'simulation-up' : simulation.delta < 0 ? 'simulation-down' : ''}>
            {simulation.delta > 0 ? '+' : ''}{simulation.delta} pts
          </span>
        </div>
        <div className="readiness-simulation-controls">
          {readiness.dimensions.map((dimension) => (
            <label key={dimension.id} className="readiness-simulation-control">
              <span>{dimension.label}</span>
              <select
                value={scenario[dimension.id] ?? dimension.status}
                disabled={!dimension.applicable}
                onChange={(event) => updateScenario(dimension.id, event.target.value)}
                aria-label={`Simulate ${dimension.label} status`}
              >
                {dimension.status !== 'Not applicable' && (
                  <option value={dimension.status}>Keep current · {dimension.status}</option>
                )}
                {dimension.status === 'Not applicable' && (
                  <option value="Not applicable">Not applicable</option>
                )}
                {scenarioStatuses
                  .filter((status) => status !== dimension.status)
                  .map((status) => <option value={status} key={status}>{status}</option>)}
              </select>
            </label>
          ))}
        </div>
      </section>

      <section className="panel readiness-dimensions">
        <div className="between">
          <div>
            <h3>Readiness by decision</h3>
            <p className="muted">
              {readiness.projectCategoryName} weights · Confirmed 100, Unclear 50, Missing 0.
              Not-applicable decisions are excluded.
            </p>
          </div>
          <span className="effective-weight">Scored weight: {readiness.effectiveWeight.toFixed(0)}%</span>
        </div>
        {readiness.dimensions.map((dimension) => (
          <article className={`readiness-dimension status-${dimension.status.toLowerCase().replace(/\s+/g, '-')}`} key={dimension.id}>
            <div className="between readiness-dimension-heading">
              <div>
                <strong>{dimension.label}</strong>
                <small>Weight: {dimension.weight.toFixed(0)}%</small>
              </div>
              <div className="dimension-result">
                <span className={`status-pill status-${dimension.status.toLowerCase().replace(/\s+/g, '-')}`}>
                  {dimension.status}
                </span>
                {dimension.applicable && <strong>{dimension.score}/100</strong>}
              </div>
            </div>
            {dimension.applicable && (
              <div
                className="readiness-bar"
                role="progressbar"
                aria-label={`${dimension.label} score`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={dimension.score}
              >
                <i style={{ width: `${dimension.score}%` }} />
              </div>
            )}
            <small className="dimension-explanation">{dimension.explanation}</small>
          </article>
        ))}
        <div className="readiness-counts" aria-label="Decision status counts">
          <div><strong>{readiness.confirmedCount}</strong><span>Confirmed</span></div>
          <div><strong>{readiness.unclearCount}</strong><span>Unclear</span></div>
          <div><strong>{readiness.missingCount}</strong><span>Missing</span></div>
          <div><strong>{readiness.notApplicableCount}</strong><span>Not applicable</span></div>
        </div>
      </section>

      <section className="panel risk-list">
        <div className="between">
          <div>
            <h3>Risks and recommended resolutions</h3>
            <p className="muted">Rule-based severity; dependency impact is derived from the local graph.</p>
          </div>
          {readiness.risks.length > 0 && (
            <button type="button" className="primary" onClick={onResolve}>Resolve decisions</button>
          )}
        </div>
        <div className="risk-level-legend" aria-label="Risk severity thresholds">
          {(['Critical', 'High', 'Medium', 'Low'] as const).map((level) => (
            <span className={`risk-badge risk-${level.toLowerCase()}`} key={level}>{level}</span>
          ))}
          <small>Critical: cycle or 3+ affected requirements · High: missing/conflict or 2+ · Medium: unclear/ambiguous or 1 · Low: residual</small>
        </div>
        {readiness.risks.length ? (
          readiness.risks.map((risk) => (
            <article className={`risk-card risk-card-${risk.level.toLowerCase()}`} key={risk.id}>
              <div className="between">
                <h4>{risk.title}</h4>
                <span className={`risk-badge risk-${risk.level.toLowerCase()}`}>{risk.level}</span>
              </div>
              <p>{risk.explanation}</p>
              <p><strong>Recommended resolution:</strong> {risk.recommendedResolution}</p>
            </article>
          ))
        ) : (
          <p className="risk-empty">No rule-based risks were detected. Review the source and confirm that the extracted requirements are accurate.</p>
        )}
      </section>

      <section className="panel prioritized-questions">
        <h3>Clarifications to prioritize</h3>
        {readiness.clarificationQuestions.length ? (
          readiness.clarificationQuestions.map((item, index) => (
            <button className="priority-question" type="button" key={item.id} onClick={onResolve}>
              <span className={`risk-badge risk-${item.priority.toLowerCase()}`}>{item.priority}</span>
              <strong>{String(index + 1).padStart(2, '0')} · {item.question}</strong>
              <small>{item.reason}</small>
            </button>
          ))
        ) : (
          <p>All applicable readiness decisions are currently confirmed.</p>
        )}
      </section>
    </div>
  );
}
