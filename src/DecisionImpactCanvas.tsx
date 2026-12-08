import { lazy, Suspense, type ComponentProps } from 'react';

const DecisionFlowGraph = lazy(() =>
  import('./DecisionFlowGraph').then((module) => ({ default: module.DecisionFlowGraph })),
);

type Props = ComponentProps<typeof DecisionFlowGraph>;

export function DecisionImpactCanvas(props: Props) {
  return (
    <Suspense
      fallback={
        <section className="panel decision-flow-loading" role="status" aria-live="polite">
          Loading the interactive dependency graph…
        </section>
      }
    >
      <DecisionFlowGraph {...props} />
    </Suspense>
  );
}
