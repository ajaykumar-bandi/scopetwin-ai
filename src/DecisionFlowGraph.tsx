import { useEffect, useMemo, useRef, useState } from 'react';
import {
  applyClarificationAnswers,
  breadthFirstSearch,
  depthFirstSearch,
  getAffectedRequirements,
  type DependencyGraph,
  type DependencyGraphNode,
} from '../shared/dependency-graph';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './decision-flow.css';

type Props = {
  graph: DependencyGraph;
  source: string;
  answers: Record<string, string>;
  onResolve: () => void;
};

type FlowNodeData = {
  item: DependencyGraphNode;
  selected: boolean;
  affected: boolean;
  dimmed: boolean;
};

type FlowNode = Node<FlowNodeData, 'scopeNode'>;
type FlowEdge = Edge<{ status: 'confirmed' | 'hypothetical' }>;

const statusLabels: Record<DependencyGraphNode['status'], string> = {
  confirmed: 'Confirmed',
  unclear: 'Needs review',
  missing: 'Missing',
  'needs-review': 'Needs review',
  resolved: 'Resolved',
  hypothetical: 'Hypothetical',
};

function graphNodeColor(status: DependencyGraphNode['status']): string {
  if (status === 'confirmed' || status === 'resolved') return '#53e5bc';
  if (status === 'missing') return '#ff8994';
  if (status === 'unclear' || status === 'needs-review') return '#ffc47b';
  return '#73c9ff';
}

function ScopeGraphNode({ data }: NodeProps<FlowNode>) {
  const { item } = data;
  return (
    <div
      className={`phase-ten-flow-node status-${item.status} ${data.selected ? 'is-selected' : ''} ${data.affected ? 'is-affected' : ''} ${data.dimmed ? 'is-dimmed' : ''}`}
      aria-label={`${item.kind}: ${item.label}. ${statusLabels[item.status]}.`}
      tabIndex={0}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} aria-label="Dependency enters node" />
      <span className="phase-ten-flow-kind">{item.kind}</span>
      <strong>{item.label}</strong>
      <small>{statusLabels[item.status]}{item.sourceTwin ? ` · ${item.sourceTwin}` : ''}</small>
      <Handle type="source" position={Position.Right} isConnectable={false} aria-label="Dependency leaves node" />
    </div>
  );
}

const nodeTypes = { scopeNode: ScopeGraphNode };

function layoutNodes(graph: DependencyGraph): Map<string, { x: number; y: number }> {
  const layerById = new Map<string, number>();
  const order = graph.topologicalOrder.length
    ? graph.topologicalOrder
    : graph.nodes.map((node) => node.id);
  const incoming = new Map(graph.nodes.map((node) => [node.id, [] as string[]]));
  for (const edge of graph.edges) incoming.get(edge.to)?.push(edge.from);

  if (graph.cycles.length === 0) {
    for (const id of order) {
      const predecessors = incoming.get(id) ?? [];
      layerById.set(id, predecessors.length
        ? Math.max(...predecessors.map((predecessor) => layerById.get(predecessor) ?? 0)) + 1
        : 0);
    }
  } else {
    for (const node of graph.nodes) {
      layerById.set(node.id, node.kind === 'requirement' ? 1 : 0);
    }
  }

  const layers = new Map<number, string[]>();
  for (const node of graph.nodes) {
    const layer = layerById.get(node.id) ?? 0;
    layers.set(layer, [...(layers.get(layer) ?? []), node.id]);
  }
  const positions = new Map<string, { x: number; y: number }>();
  for (const [layer, ids] of layers) {
    ids.forEach((id, index) => {
      positions.set(id, { x: 70 + layer * 330, y: 58 + index * 138 });
    });
  }
  return positions;
}

function displayedWalk(ids: string[], graph: DependencyGraph): string {
  const labelById = new Map(graph.nodes.map((node) => [node.id, node.label]));
  const labels = ids.map((id) => labelById.get(id) ?? id);
  const visible = labels.slice(0, 7);
  return `${visible.join(' → ')}${labels.length > visible.length ? ` → +${labels.length - visible.length} more` : ''}`;
}

export function DecisionFlowGraph({ graph, source, answers, onResolve }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState('');
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>([]);
  const [fullscreen, setFullscreen] = useState(false);
  const [canvasError, setCanvasError] = useState('');
  const resolvedGraph = useMemo(
    () => applyClarificationAnswers(graph, answers, source),
    [graph, answers, source],
  );
  const selectedNode =
    resolvedGraph.nodes.find((node) => node.id === selectedId) ??
    resolvedGraph.nodes.find((node) => node.kind === 'decision') ??
    resolvedGraph.nodes[0];
  const affected = useMemo(
    () => selectedNode ? getAffectedRequirements(resolvedGraph, selectedNode.id) : [],
    [resolvedGraph, selectedNode],
  );
  const affectedIds = useMemo(() => new Set(affected.map((node) => node.id)), [affected]);
  const selectedWalk = useMemo(
    () => selectedNode && selectedNode.id in resolvedGraph.adjacencyList
      ? new Set(breadthFirstSearch(resolvedGraph, selectedNode.id))
      : new Set<string>(),
    [resolvedGraph, selectedNode],
  );
  const bfsResult = useMemo(
    () => selectedNode && selectedNode.id in resolvedGraph.adjacencyList
      ? breadthFirstSearch(resolvedGraph, selectedNode.id)
      : [],
    [resolvedGraph, selectedNode],
  );
  const dfsResult = useMemo(
    () => selectedNode && selectedNode.id in resolvedGraph.adjacencyList
      ? depthFirstSearch(resolvedGraph, selectedNode.id)
      : [],
    [resolvedGraph, selectedNode],
  );
  const selectedImpact = resolvedGraph.decisionImpacts.find(
    (impact) => impact.decisionId === selectedNode?.id,
  );
  const criticalDecisions = resolvedGraph.decisionImpacts.filter(
    (impact) => impact.criticalBlocker && !impact.hypothetical,
  );

  useEffect(() => {
    const positions = layoutNodes(resolvedGraph);
    setNodes((current) => {
      const currentPositions = new Map(current.map((node) => [node.id, node.position]));
      return resolvedGraph.nodes.map((item) => ({
        id: item.id,
        type: 'scopeNode',
        position: currentPositions.get(item.id) ?? positions.get(item.id) ?? { x: 70, y: 58 },
        data: {
          item,
          selected: selectedNode?.id === item.id,
          affected: affectedIds.has(item.id),
          dimmed: Boolean(selectedNode && item.id !== selectedNode.id && !selectedWalk.has(item.id)),
        },
      }));
    });

    setEdges(resolvedGraph.edges.map((edge, index) => {
      const emphasized = selectedWalk.has(edge.from) && selectedWalk.has(edge.to);
      const color = emphasized
        ? '#53e5bc'
        : edge.status === 'confirmed'
          ? '#53e5bc'
          : '#73c9ff';
      return {
        id: `${edge.from}-${edge.to}-${index}`,
        source: edge.from,
        target: edge.to,
        type: 'smoothstep',
        data: { status: edge.status },
        label: edge.status === 'confirmed' ? 'Verified' : 'Possible',
        labelShowBg: true,
        labelStyle: { fill: color, fontSize: 10, fontWeight: 650 },
        labelBgStyle: { fill: 'var(--xyflow-label-bg, #10232e)', fillOpacity: 0.96 },
        labelBgPadding: [5, 3],
        labelBgBorderRadius: 4,
        markerEnd: { type: MarkerType.ArrowClosed, color },
        style: {
          stroke: color,
          strokeWidth: emphasized ? 2.8 : 1.7,
          strokeDasharray: edge.status === 'hypothetical' ? '6 5' : undefined,
          opacity: selectedNode && !emphasized ? 0.34 : 1,
        },
      };
    }));
  }, [resolvedGraph, selectedNode, affectedIds, selectedWalk, setNodes, setEdges]);

  useEffect(() => {
    const syncFullscreen = () => setFullscreen(document.fullscreenElement === containerRef.current);
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  async function toggleFullscreen() {
    setCanvasError('');
    try {
      if (document.fullscreenElement === containerRef.current) {
        await document.exitFullscreen();
      } else {
        await containerRef.current?.requestFullscreen();
      }
    } catch (error) {
      setCanvasError(error instanceof Error ? error.message : 'Fullscreen mode is unavailable.');
    }
  }

  return (
    <section className="panel decision-canvas-panel" aria-label="Interactive dependency graph">
      <div className="dependency-summary">
        <strong>{resolvedGraph.nodes.length} nodes</strong>
        <span>{resolvedGraph.edges.length} directed dependencies</span>
        <span>{criticalDecisions.length} critical blockers</span>
      </div>
      {resolvedGraph.cycles.length > 0 && (
        <div className="graph-warning" role="alert">
          Circular dependencies found. Resolve the cycle before using the proposed decision order.
        </div>
      )}
      {criticalDecisions.length > 0 && (
        <div className="graph-warning">
          Prioritized blocker: {criticalDecisions.map((impact) => impact.label).join('; ')}
        </div>
      )}
      <div className="decision-flow-toolbar">
        <div className="decision-flow-legend" aria-label="Node status legend">
          {(['confirmed', 'unclear', 'missing', 'hypothetical'] as const).map((status) => (
            <span className={`decision-flow-legend-item status-${status}`} key={status}>
              <i aria-hidden="true" />{statusLabels[status]}
            </span>
          ))}
        </div>
        <button
          type="button"
          className="secondary"
          onClick={() => void toggleFullscreen()}
          disabled={!document.fullscreenEnabled}
          aria-label={fullscreen ? 'Exit fullscreen graph' : 'Open graph fullscreen'}
          title={fullscreen ? 'Exit fullscreen' : 'Fullscreen graph'}
        >
          {fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
        </button>
      </div>
      {canvasError && <p className="decision-flow-error" role="alert">{canvasError}</p>}
      <div ref={containerRef} className={`decision-flow-viewport ${fullscreen ? 'is-fullscreen' : ''}`}>
        {resolvedGraph.nodes.length ? (
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeClick={(_event, node) => setSelectedId(node.id)}
            nodesDraggable
            nodesConnectable={false}
            edgesFocusable
            defaultViewport={{ x: 24, y: 24, zoom: 0.85 }}
            minZoom={0.25}
            maxZoom={1.6}
            proOptions={{ hideAttribution: false }}
            aria-label="Dependency graph. Use arrow keys to navigate nodes, and controls to zoom or fit."
          >
            <Background gap={20} />
            <Controls showInteractive={false} />
            <MiniMap
              pannable
              zoomable
              nodeColor={(node) => {
                const item = (node as FlowNode).data?.item;
                return item ? graphNodeColor(item.status) : '#355664';
              }}
            />
          </ReactFlow>
        ) : (
          <div className="decision-flow-empty">
            <h3>No dependency nodes</h3>
            <p>Analyze a customer request to build a graph from validated requirements.</p>
          </div>
        )}
      </div>
      <div className="decision-flow-details">
        <section className="dependency-inspector" aria-live="polite">
          <div className="between">
            <div>
              <span className="eyebrow">SELECTED NODE</span>
              <h3>{selectedNode?.label ?? 'Select a graph node'}</h3>
            </div>
            {selectedImpact && (
              <span className={`risk-badge risk-${selectedImpact.priority === 'Critical' ? 'critical' : selectedImpact.priority === 'High' ? 'high' : selectedImpact.priority === 'Moderate' ? 'medium' : 'low'}`}>
                {selectedImpact.priority} impact
              </span>
            )}
          </div>
          {selectedNode && (
            <>
              <p>
                Status: <strong>{statusLabels[selectedNode.status]}</strong>
                {selectedNode.description ? ` · ${selectedNode.description}` : ''}
              </p>
              {selectedNode.sourceEvidence && (
                <blockquote className="decision-flow-evidence">
                  <span>{selectedNode.status === 'confirmed' ? 'Original request evidence' : 'Candidate wording'}</span>
                  <q>{selectedNode.sourceEvidence}</q>
                </blockquote>
              )}
              {selectedImpact && (
                <p>
                  Downstream impact: {selectedImpact.downstreamCount} requirement
                  {selectedImpact.downstreamCount === 1 ? '' : 's'}
                  {selectedImpact.resolved ? ' · no longer blocking' : ''}
                  {selectedImpact.hypothetical ? ' · hypothetical only' : ''}
                </p>
              )}
              {selectedNode.status !== 'resolved' && selectedNode.kind === 'decision' && !selectedImpact?.hypothetical && (
                <button className="primary" type="button" onClick={onResolve}>
                  Add client clarification
                </button>
              )}
              <h4>Affected requirements</h4>
              {affected.length ? (
                <ul>
                  {affected.map((requirement) => (
                    <li key={requirement.id}>
                      {requirement.label} <span>({statusLabels[requirement.status]})</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No downstream requirements are currently identified for this node.</p>
              )}
              <div className="decision-traversals">
                <div>
                  <strong>BFS downstream</strong>
                  <p>{displayedWalk(bfsResult, resolvedGraph)}</p>
                </div>
                <div>
                  <strong>DFS dependency chain</strong>
                  <p>{displayedWalk(dfsResult, resolvedGraph)}</p>
                </div>
              </div>
            </>
          )}
        </section>
        <section className="dependency-order">
          <h3>Decision resolution order</h3>
          {resolvedGraph.cycles.length ? (
            <p>Unavailable until cycles are resolved: {resolvedGraph.cycles.map((cycle) => cycle.join(' → ')).join('; ')}</p>
          ) : resolvedGraph.topologicalOrder.length ? (
            <ol>
              {resolvedGraph.topologicalOrder.map((id) => {
                const node = resolvedGraph.nodes.find((candidate) => candidate.id === id);
                return <li key={id}>{node?.label ?? id}</li>;
              })}
            </ol>
          ) : (
            <p>No nodes to order yet.</p>
          )}
        </section>
      </div>
      {resolvedGraph.rejectedDependencies.length > 0 && (
        <details className="rejected-dependencies">
          <summary>{resolvedGraph.rejectedDependencies.length} hypothetical dependencies not linked</summary>
          <ul>
            {resolvedGraph.rejectedDependencies.map((item, index) => (
              <li key={`${item.source}-${index}`}>
                {item.source}: {item.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
