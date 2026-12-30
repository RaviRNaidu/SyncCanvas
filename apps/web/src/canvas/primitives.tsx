import { memo, useState } from "react";
import Markdown from "react-markdown";
import { BaseEdge, EdgeLabelRenderer, Handle, NodeResizer, Position, getBezierPath } from "@xyflow/react";
import type { EdgeProps, NodeProps } from "@xyflow/react";
import type { CanvasNode, EdgeKind } from "@synccanvas/shared";
import { useCanvas } from "./runtime.js";
import type { FlowNode, FlowEdge } from "./runtime.js";

const colours = ["#f6dd91", "#a7e5cf", "#b7cef8", "#e9b7cd"];
const ports = [Position.Top, Position.Right, Position.Bottom, Position.Left];
const NodeCard = memo(function NodeCard({ id, data: { record: node }, selected }: NodeProps<FlowNode>) {
  const { writable, edit } = useCanvas();
  const [preview, setPreview] = useState(true);
  const update = (fields: Partial<CanvasNode>, typing = false) => edit({ updateNodes: [{ id, ...fields }] }, typing);
  const frame = node.type === "frame";
  const diagram = node.type === "diagram";
  const sticky = node.type === "sticky";
  const doc = node.type === "doc";
  return <article className={"primitive primitive-" + node.type + " shape-" + (node.style.shape ?? "service")}
    style={sticky ? { backgroundColor: node.style.colour ?? colours[0] } : undefined}>
    {frame && writable && <NodeResizer isVisible={selected} minWidth={240} minHeight={160} />}
    <header className="primitive-head">
      <span>{node.type}</span>
      {doc && writable && <button className="nodrag" onClick={() => setPreview(!preview)}>{preview ? "Edit" : "Preview"}</button>}
      {diagram && writable && <select className="nodrag" aria-label="Diagram shape" value={node.style.shape ?? "service"}
        onChange={(e) => update({ style: { ...node.style, shape: e.target.value } })}>
        {["service", "rectangle", "diamond"].map((shape) => <option key={shape}>{shape}</option>)}
      </select>}
    </header>
    <input aria-label={node.type + " title"} className="node-title nodrag nopan" value={node.title} readOnly={!writable}
      onChange={(e) => update({ title: e.target.value }, true)} />
    {!frame && (doc && (preview || !writable)
      ? <div className="markdown nodrag nopan nowheel"><Markdown skipHtml components={{ img: () => null }}>{node.body || "_Empty document_"}</Markdown></div>
      : <textarea className="node-body nodrag nopan nowheel" aria-label={diagram ? "Diagram subtitle" : node.type + " body"}
          placeholder={diagram ? "Subtitle" : doc ? "Write Markdown…" : "Write a note…"}
          readOnly={!writable} value={node.body} onChange={(e) => update({ body: e.target.value }, true)} />)}
    {sticky && <footer className="sticky-footer">
      <input className="nodrag" aria-label="Tags" placeholder="Tags" readOnly={!writable}
        defaultValue={node.meta?.tags?.join(", ")} key={node.meta?.tags?.join(",")}
        onBlur={(e) => {
          const tags = e.target.value.split(",").map((tag) => tag.trim()).filter(Boolean);
          if (tags.join(",") !== (node.meta?.tags ?? []).join(",")) update({ meta: { tags } });
        }} />
      {writable && colours.map((colour) => <button key={colour} className="swatch nodrag" aria-label={"Sticky colour " + colour}
        style={{ background: colour }} onClick={() => update({ style: { ...node.style, colour } })} />)}
    </footer>}
    {!frame && ports.map((side) => <Handle key={side} type="source" id={side} position={side} isConnectable={writable} />)}
  </article>;
});

const styles = {
  flow: { stroke: "#9faecc" },
  dependency: { stroke: "#c6acec", strokeDasharray: "6 4" },
  roadmap: { stroke: "#80ead2", strokeWidth: 3 },
};
const Connector = memo(function Connector(props: EdgeProps<FlowEdge>) {
  const { writable, edit } = useCanvas();
  const record = props.data!.record;
  const [path, x, y] = getBezierPath(props);
  return <>
    <BaseEdge id={props.id} path={path} markerEnd={props.markerEnd} style={styles[record.kind]} />
    <EdgeLabelRenderer>
      <div className="edge-caption nodrag nopan" style={{ transform: "translate(-50%, -50%) translate(" + x + "px," + y + "px)" }}>
        <input aria-label="Edge label" placeholder={record.kind} value={record.label} readOnly={!writable}
          onChange={(e) => edit({ updateEdges: [{ id: props.id, label: e.target.value }] }, true)} />
        {writable && props.selected && <select aria-label="Edge kind" value={record.kind}
          onChange={(e) => edit({ updateEdges: [{ id: props.id, kind: e.target.value as EdgeKind }] })}>
          {Object.keys(styles).map((kind) => <option key={kind}>{kind}</option>)}
        </select>}
      </div>
    </EdgeLabelRenderer>
  </>;
});

export const nodeTypes = { sticky: NodeCard, doc: NodeCard, diagram: NodeCard, frame: NodeCard };
export const edgeTypes = { connector: Connector };
