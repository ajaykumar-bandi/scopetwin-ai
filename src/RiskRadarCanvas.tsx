import { lazy, Suspense } from 'react';
import type { Props } from './RiskRadarCanvasView';

const RiskRadarView = lazy(() =>
  import('./RiskRadarCanvasView').then((module) => ({ default: module.RiskRadarCanvas })),
);

export function RiskRadarCanvas(props: Props) {
  return (
    <Suspense
      fallback={
        <section className="panel" role="status" aria-live="polite">
          Loading Risk Radar…
        </section>
      }
    >
      <RiskRadarView {...props} />
    </Suspense>
  );
}
