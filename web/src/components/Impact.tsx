import { useMemo, useState } from "react";
import type { GraphLink } from "../graphModel";
import { importImpact, importPath } from "../impact";
import "./impact.css";

interface Props {
  file: string;
  links: GraphLink[];
  navigate: (id: string, line?: number) => void;
  editor?: boolean;
}

export default function Impact({ file, links, navigate, editor }: Props) {
  const [types, setTypes] = useState(true);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(20);
  const [expanded, setExpanded] = useState("");
  const impact = useMemo(() => importImpact(file, links, types), [file, links, types]);
  const rows = Array.from(impact.values());
  const direct = rows.filter(({ depth }) => depth === 1).length;
  const needle = query.trim().toLowerCase();
  const matches = rows.filter(row => row.file.toLowerCase().includes(needle));
  return (
    <details className="impact">
      <summary>Change impact · {direct} direct · {rows.length - direct} indirect</summary>
      <p>Potential dependents through visible imports. A path does not guarantee a breaking change.</p>
      <label><input type="checkbox" checked={types} onChange={e => setTypes(e.target.checked)} /> Include type-only imports</label>
      {rows.length > 0 && <input type="search" aria-label="Filter dependents" placeholder="Filter by file path"
        value={query} onChange={e => { setQuery(e.target.value); setLimit(20); }} />}
      {!matches.length && <p>{rows.length ? "No matching files." : "No importers found."}</p>}
      {matches.slice(0, limit).map(row => (
        <div className="impact-row" key={row.file}>
          <button type="button" onClick={() => navigate(row.file, row.line)}
            title={editor ? "Open import in editor" : "Inspect file"}>
            {row.file}{editor && row.line ? ':' + row.line : ''}
          </button>
          {row.depth > 1 && <button type="button" aria-expanded={expanded === row.file}
            onClick={() => setExpanded(expanded === row.file ? "" : row.file)}>
            {expanded === row.file ? "Hide path" : row.depth + " hops"}
          </button>}
          {expanded === row.file && row.depth > 1 &&
            <p>{importPath(row.file, impact).join(" → ")}</p>}
        </div>
      ))}
      {matches.length > limit && <button type="button" onClick={() => setLimit(limit + 20)}>
        Show more ({matches.length - limit} remaining)
      </button>}
    </details>
  );
}
