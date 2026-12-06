
import React, { useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Html, Line, OrbitControls, Stars } from "@react-three/drei";
import { Search, X, RotateCcw, Maximize2 } from "lucide-react";

function hashAngle(value) {
  let hash = 0;
  for (let i = 0; i < String(value).length; i += 1) {
    hash = (hash * 31 + String(value).charCodeAt(i)) | 0;
  }
  return (Math.abs(hash) % 10000) / 10000 * Math.PI * 2;
}

// Deterministic force-based layout
function buildLayout(nodes = [], edges = []) {
  const count = nodes.length;
  if (!count) return {};

  const points = nodes.map((node, index) => {
    const angle = hashAngle(node.id ?? node.label ?? index);
    const isDoc = node.type === "document";
    const ring = isDoc ? 2.65 : 1.55;
    const offset = (index / Math.max(count, 1)) * Math.PI * 2;

    return {
      x: Math.cos(angle + offset) * ring,
      y: Math.sin(angle + offset) * ring * 0.72,
      z: Math.sin(angle * 1.7 + index) * (isDoc ? 0.42 : 0.72),
    };
  });

  const indexById = new Map(nodes.map((node, index) => [node.id, index]));

  const links = edges
    .map(edge => [
      indexById.get(edge.source),
      indexById.get(edge.target),
    ])
    .filter(([a, b]) => a !== undefined && b !== undefined);

  for (let pass = 0; pass < 115; pass += 1) {
    const forces = points.map(() => ({ x: 0, y: 0, z: 0 }));

    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        const dx = points[i].x - points[j].x;
        const dy = points[i].y - points[j].y;
        const dz = points[i].z - points[j].z;

        const d2 = dx * dx + dy * dy + dz * dz + 0.035;
        const distance = Math.sqrt(d2);
        const strength = 0.105 / d2;

        const fx = (dx / distance) * strength;
        const fy = (dy / distance) * strength;
        const fz = (dz / distance) * strength * 0.65;

        forces[i].x += fx;
        forces[i].y += fy;
        forces[i].z += fz;

        forces[j].x -= fx;
        forces[j].y -= fy;
        forces[j].z -= fz;
      }
    }

    links.forEach(([a, b]) => {
      const dx = points[b].x - points[a].x;
      const dy = points[b].y - points[a].y;
      const dz = points[b].z - points[a].z;

      const distance =
        Math.sqrt(dx * dx + dy * dy + dz * dz) + 0.001;

      const target =
        nodes[a].type === nodes[b].type ? 2.0 : 2.45;

      const strength = (distance - target) * 0.006;

      const fx = (dx / distance) * strength;
      const fy = (dy / distance) * strength;
      const fz = (dz / distance) * strength;

      forces[a].x += fx;
      forces[a].y += fy;
      forces[a].z += fz;

      forces[b].x -= fx;
      forces[b].y -= fy;
      forces[b].z -= fz;
    });

    const cooling = 0.72 * (1 - pass / 150);

    points.forEach((point, i) => {
      point.x += Math.max(-0.075, Math.min(0.075, forces[i].x)) * cooling;
      point.y += Math.max(-0.075, Math.min(0.075, forces[i].y)) * cooling;
      point.z += Math.max(-0.045, Math.min(0.045, forces[i].z)) * cooling;
    });
  }

  const maxRadius = Math.max(
    ...points.map(p => Math.hypot(p.x, p.y, p.z)),
    1
  );

  const scale = 3.05 / maxRadius;

  return Object.fromEntries(
    nodes.map((node, index) => [
      node.id,
      [
        points[index].x * scale,
        points[index].y * scale,
        points[index].z * scale,
      ],
    ])
  );
}

function NeuralNode({
  node,
  position,
  selected,
  highlighted,
  onSelect,
  index,
  searchMatch,
}) {
  const mesh = useRef();
  const isDocument = node.type === "document";

  const color = isDocument ? "#55e6ff" : "#b69cff";

  const fullLabel =
    node.filename || node.label || `Node ${node.id}`;

  const shortLabel =
    fullLabel.length > 25
      ? `${fullLabel.slice(0, 23)}…`
      : fullLabel;

  useFrame(({ clock }) => {
    if (!mesh.current) return;

    const pulse =
      1 + Math.sin(clock.elapsedTime * 1.8 + index * 0.55) * 0.035;

    mesh.current.scale.setScalar(
      pulse * (selected ? 1.32 : 1)
    );
  });

  const labelDirection = position[0] >= 0 ? 1 : -1;

  return (
    <group position={position}>
      {selected && (
        <mesh>
          <sphereGeometry args={[isDocument ? 0.29 : 0.23, 24, 24]} />
          <meshBasicMaterial
            color={color}
            transparent
            opacity={0.12}
          />
        </mesh>
      )}

      <mesh
        ref={mesh}
        onClick={event => {
          event.stopPropagation();
          onSelect(node);
        }}
      >
        <sphereGeometry
          args={[isDocument ? 0.145 : 0.105, 28, 28]}
        />

        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={selected ? 3.4 : 1.65}
          roughness={0.2}
          metalness={0.18}
          transparent
          opacity={highlighted ? 1 : 0.24}
        />
      </mesh>

      <Html
        position={[
          labelDirection * (isDocument ? 0.22 : 0.16),
          isDocument ? 0.19 : 0.15,
          0,
        ]}
        center={false}
        distanceFactor={8}
        style={{
          pointerEvents: "none",
          width: isDocument ? "148px" : "104px",
          transform: labelDirection < 0 ? "translateX(-100%)" : "none",
          textAlign: labelDirection < 0 ? "right" : "left",
          color:
            highlighted || searchMatch
              ? isDocument ? "#c9f8ff" : "#e4d9ff"
              : "#65708c",
          fontSize: isDocument ? "10px" : "9px",
          fontWeight: selected ? 800 : 650,
          lineHeight: 1.2,
          whiteSpace: "normal",
          overflowWrap: "anywhere",
          textShadow: "0 1px 8px #050817, 0 0 5px #050817",
          opacity: highlighted || searchMatch ? 1 : 0.35,
        }}
      >
        {shortLabel}
      </Html>
    </group>
  );
}

function NeuralScene({ graph, selected, onSelect, searchTerm }) {
  const core = useRef();

  const nodes = graph?.nodes || [];
  const edges = graph?.edges || [];

  const positions = useMemo(
    () => buildLayout(nodes, edges),
    [nodes, edges]
  );

  const related = useMemo(() => {
    if (!selected) {
      return new Set(nodes.map(node => node.id));
    }

    const ids = new Set([selected.id]);

    edges.forEach(edge => {
      if (edge.source === selected.id) ids.add(edge.target);
      if (edge.target === selected.id) ids.add(edge.source);
    });

    return ids;
  }, [selected, edges, nodes]);

  const matches = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();

    if (!query) return new Set();

    return new Set(
      nodes
        .filter(node =>
          `${node.label || ""} ${node.filename || ""}`
            .toLowerCase()
            .includes(query)
        )
        .map(node => node.id)
    );
  }, [nodes, searchTerm]);

  useFrame((state, delta) => {
    if (core.current) {
      core.current.rotation.y += delta * 0.09;

      core.current.rotation.x =
        Math.sin(state.clock.elapsedTime * 0.22) * 0.045;
    }
  });

  return (
    <>
      <ambientLight intensity={0.75} />

      <pointLight
        position={[4, 5, 5]}
        intensity={2.5}
        color="#4bdcff"
      />

      <pointLight
        position={[-4, -3, -4]}
        intensity={2.0}
        color="#9875ff"
      />

      <Stars
        radius={55}
        depth={45}
        count={1150}
        factor={2.2}
        fade
        speed={0.35}
      />

      <group ref={core}>
        <mesh>
          <icosahedronGeometry args={[0.78, 2]} />
          <meshBasicMaterial
            color="#7661e8"
            wireframe
            transparent
            opacity={0.22}
          />
        </mesh>

        <mesh>
          <icosahedronGeometry args={[0.62, 1]} />
          <meshBasicMaterial
            color="#37d9ff"
            wireframe
            transparent
            opacity={0.12}
          />
        </mesh>
      </group>

      {edges.map((edge, index) => {
        const start = positions[edge.source];
        const end = positions[edge.target];

        if (!start || !end) return null;

        const active =
          !selected ||
          (related.has(edge.source) && related.has(edge.target));

        return (
          <Line
            key={`edge-${index}`}
            points={[start, end]}
            color={active ? "#54dfff" : "#34405f"}
            lineWidth={
              active ? (selected ? 1.8 : 1.05) : 0.45
            }
            transparent
            opacity={
              active ? (selected ? 0.82 : 0.38) : 0.09
            }
          />
        );
      })}

      {nodes.map((node, index) => (
        <NeuralNode
          key={node.id}
          node={node}
          index={index}
          position={positions[node.id] || [0, 0, 0]}
          selected={selected?.id === node.id}
          highlighted={related.has(node.id)}
          searchMatch={matches.has(node.id)}
          onSelect={onSelect}
        />
      ))}
    </>
  );
}

export default function NeuralBrain3D({
  graph,
  selected,
  onSelect,
}) {
  const [searchTerm, setSearchTerm] = useState("");
  const [autoRotate, setAutoRotate] = useState(true);

  const controls = useRef();

  const nodes = graph?.nodes || [];
  const stats = graph?.stats || {};

  const searchMatches = searchTerm.trim()
    ? nodes.filter(node =>
        `${node.label || ""} ${node.filename || ""}`
          .toLowerCase()
          .includes(searchTerm.trim().toLowerCase())
      ).length
    : 0;

  const selectedName =
    selected?.filename || selected?.label || "";

  return (
    <section className="neural-final">
      <div className="neural-final-head">
        <div>
          <div className="neural-final-kicker">
            PROJECT ECHO · LIVE KNOWLEDGE MAP
          </div>

          <h2>
            AI Neural Memory Brain 
          </h2>

          <p>
            Explore the connections between your stored documents and concepts
          </p>
        </div>

        <div className="neural-final-live">
          <i /> LIVE KNOWLEDGE
        </div>
      </div>

      <div className="neural-final-toolbar">
        <div className="neural-final-search">
          <Search size={15} />

          <input
            value={searchTerm}
            onChange={event => setSearchTerm(event.target.value)}
            placeholder="Search documents or concepts…"
            aria-label="Search knowledge graph"
          />

          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm("")}
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="neural-final-actions">
          <button
            type="button"
            onClick={() => setAutoRotate(value => !value)}
          >
            {autoRotate ? "Pause rotation" : "Resume rotation"}
          </button>

          <button
            type="button"
            onClick={() => {
              onSelect(null);
              controls.current?.reset();
            }}
          >
            <RotateCcw size={13} /> Reset view
          </button>
        </div>
      </div>

      {searchTerm && (
        <div className="neural-final-search-status">
          {searchMatches} matching node(s) highlighted
        </div>
      )}

      <div className="neural-final-stage">
        {nodes.length ? (
          <Canvas
            camera={{ position: [0, 0, 9.2], fov: 43 }}
            dpr={[1, 1.65]}
            gl={{ antialias: true, alpha: true }}
          >
            <color attach="background" args={["#070b19"]} />

            <NeuralScene
              graph={graph}
              selected={selected}
              onSelect={onSelect}
              searchTerm={searchTerm}
            />

            <OrbitControls
              ref={controls}
              enablePan
              enableZoom
              minDistance={4.8}
              maxDistance={16}
              rotateSpeed={0.72}
              autoRotate={autoRotate}
              autoRotateSpeed={0.24}
              enableDamping
              dampingFactor={0.06}
            />
          </Canvas>
        ) : (
          <div className="neural-final-empty">
            No knowledge nodes found. Upload a PDF or TXT document to build your memory graph.
          </div>
        )}
      </div>

      <div className="neural-final-footer">
        <div className="neural-final-legend">
          <span><i className="doc-dot" /> Documents</span>
          <span><i className="concept-dot" /> Concepts</span>
          <span><i className="line-dot" /> Connections</span>
        </div>

        <div className="neural-final-stats">
          <b>{stats.documents ?? nodes.filter(n => n.type === "document").length}</b> docs
          <b>{stats.concepts ?? nodes.filter(n => n.type === "concept").length}</b> concepts
          <b>{stats.connections ?? graph?.edges?.length ?? 0}</b> links
        </div>
      </div>

      {selected && (
        <div className="neural-final-selection">
          <div>
            <span>
              SELECTED {selected.type === "document" ? "DOCUMENT" : "CONCEPT"}
            </span>

            <strong title={selectedName}>{selectedName}</strong>

            <small>
              {selected.type === "document"
                ? `${selected.concept_count ?? "Connected"} concept connections`
                : `${selected.document_count ?? "Related"} document connections`}
            </small>
          </div>

          <button
            type="button"
            onClick={() => onSelect(null)}
            aria-label="Clear selection"
          >
            <X size={16} />
          </button>
        </div>
      )}

      <div className="neural-final-hint">
        <Maximize2 size={12} />
        Drag to rotate · Scroll to zoom · Select a node to inspect its connections
      </div>
    </section>
  );
}
