/**
 * Render Tome HTTP payloads as compact Markdown for a model to read.
 * Ids and projection types are always printed so they can be passed back to tools.
 */
import type {
  DatabaseViewDetail,
  EditorNodePageDetail,
  NodeSummary,
  RelationTableSection,
  RelationshipTypeOption,
  TableRowsWindow,
} from "tome-graph-interfaces";
import type { TomeCorpusPublic } from "tome-http/client";

const MAX_STRUCTURED_VALUE_CHARS = 4000;

function windowNote(window: TableRowsWindow, shown: number): string {
  if (!window.hasMore && window.offset === 0) return "";
  const from = shown === 0 ? window.offset : window.offset + 1;
  const to = window.offset + shown;
  return `\n_Rows ${from}–${to} of ${window.total}. Use tome_list_rows with offset ${to} for more._`;
}

function cellsSuffix(cells: Record<string, string> | undefined): string {
  if (!cells) return "";
  const parts = Object.entries(cells)
    .filter(([, v]) => v !== "" && v != null)
    .map(([k, v]) => `${k}: ${v}`);
  return parts.length ? ` — ${parts.join("; ")}` : "";
}

export function renderRelationRows(section: RelationTableSection): string {
  const lines = section.rows.map(
    (row) => `- ${row.name} (\`${row.targetId}\`)${cellsSuffix(row.cells)}`,
  );
  return lines.join("\n") + windowNote(section.rowsWindow, section.rows.length);
}

export function renderDatabaseRows(view: DatabaseViewDetail): string {
  const lines = view.rows.map((row) => {
    const relationCells = row.relationCells ?? {};
    // Relation columns also appear in `cells` as display text; print them once, with ids.
    const parts = [
      ...Object.entries(row.cells)
        .filter(([k, v]) => !(k in relationCells) && v !== "" && v != null)
        .map(([k, v]) => `${k}: ${v}`),
      ...Object.entries(relationCells)
        .filter(([, links]) => links.length > 0)
        .map(
          ([k, links]) =>
            `${k}: ${links.map((l) => `${l.title || "Untitled"} (\`${l.targetId}\`)`).join(", ")}`,
        ),
    ];
    return `- ${row.name} (\`${row.nodeId}\`)${parts.length ? ` — ${parts.join("; ")}` : ""}`;
  });
  return lines.join("\n") + windowNote(view.rowsWindow, view.rows.length);
}

function renderStructuredValue(value: unknown): string {
  if (value == null) return "_(unset)_";
  let text = JSON.stringify(value, null, 2);
  if (text.length > MAX_STRUCTURED_VALUE_CHARS) {
    text = `${text.slice(0, MAX_STRUCTURED_VALUE_CHARS)}\n… (truncated)`;
  }
  return `\`\`\`json\n${text}\n\`\`\``;
}

/** Full node page: header, properties, body (storage Markdown), relationships, backlinks. */
export function renderNodePage(page: EditorNodePageDetail, bodyMarkdown: string): string {
  const out: string[] = [];
  out.push(`# ${page.title || "Untitled"}`);
  const meta = [`id: \`${page.id}\``];
  if (page.primaryTypeTitle) meta.push(`type: ${page.primaryTypeTitle}`);
  if (page.corpus) meta.push(`corpus: ${page.corpus}${page.corpusReadonly ? " (readonly)" : ""}`);
  if (page.isTypeTable) meta.push("type table");
  if (page.archived) meta.push("ARCHIVED");
  if (page.metadata.modifiedAt) meta.push(`modified: ${page.metadata.modifiedAt}`);
  out.push(meta.join(" · "));

  if (page.properties && page.properties.columns.length > 0) {
    const p = page.properties;
    out.push(`\n## Properties (${p.typeTitle}, database \`${p.databaseId}\`)`);
    for (const key of p.columns) {
      const def = p.columnDefs?.find((d) => d.key === key);
      const label = def ? `${def.name} (\`${key}\`, ${def.type})` : `\`${key}\``;
      const value = p.cells[key];
      out.push(`- ${label}: ${value === undefined || value === "" ? "_(unset)_" : value}`);
    }
  }

  out.push("\n## Body");
  out.push(bodyMarkdown.trim() ? bodyMarkdown.trimEnd() : "_(empty)_");

  const filled: string[] = [];
  const empty: string[] = [];
  for (const section of page.sections) {
    if (section.type === "relations") {
      const head = `${section.title} \`${section.label}\``;
      if (section.rowsWindow.total === 0) {
        empty.push(head);
      } else {
        filled.push(`\n### ${head} (${section.rowsWindow.total})\n${renderRelationRows(section)}`);
      }
    } else if (section.type === "database") {
      const view = section.databaseView;
      out.push(
        `\n## ${view.sectionTitle} (${view.rowsWindow.total} members; tab: ${view.tabs.activeTabId})`,
      );
      out.push(view.rows.length ? renderDatabaseRows(view) : "_(none)_");
    } else if (section.type === "property") {
      out.push(`\n## ${section.title} (\`${section.key}\`, ${section.columnType})`);
      out.push(renderStructuredValue(section.value));
    }
  }

  if (filled.length || empty.length) {
    out.push("\n## Relationships");
    out.push(...filled);
    if (empty.length) out.push(`\nEmpty relationship sections: ${empty.join(", ")}`);
  }

  if (page.metadata.backlinks.length) {
    out.push("\n## Backlinks (body links from other nodes)");
    for (const b of page.metadata.backlinks) out.push(`- ${b.title} (\`${b.sourceId}\`)`);
  }
  return out.join("\n");
}

export function renderSearchResults(results: NodeSummary[]): string {
  if (results.length === 0) return "No matches.";
  return results
    .map((r) => {
      const type = r.primaryTypeTitle ? ` — ${r.primaryTypeTitle}` : "";
      const corpus = r.corpusLabel ? ` [${r.corpusLabel}]` : "";
      const preview = r.matchPreview?.parts
        .map((p) => (p.highlight ? `**${p.text}**` : p.text))
        .join("")
        .trim();
      return `- ${r.title} (\`${r.id}\`)${type}${corpus}${preview ? `\n  > ${preview}` : ""}`;
    })
    .join("\n");
}

/** Group directed projections (`ULID:0` / `ULID:1`) by relationship type. */
export function renderRelationshipTypes(types: RelationshipTypeOption[]): string {
  const byUlid = new Map<string, Map<string, string>>();
  for (const t of types) {
    const [ulid, side] = t.type.split(":");
    if (!ulid) continue;
    const sides = byUlid.get(ulid) ?? new Map<string, string>();
    sides.set(side ?? "", t.label);
    byUlid.set(ulid, sides);
  }
  const lines = [...byUlid.entries()].map(([ulid, sides]) => {
    const parts = [...sides.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([side, label]) => `\`${ulid}:${side}\` ${label}`);
    return `- ${parts.join(" ⇄ ")}`;
  });
  return lines.join("\n");
}

export function renderOverview(
  corpora: TomeCorpusPublic[],
  typeTables: { id: string; title: string }[],
): string {
  const out: string[] = ["## Corpora"];
  for (const c of corpora) {
    out.push(
      `- ${c.label} (\`${c.id}\`, ${c.access}) — home \`${c.homeNodeId}\`, archive \`${c.archiveNodeId}\``,
    );
  }
  out.push("\n## Types (type tables)");
  const sorted = [...typeTables].sort((a, b) => a.title.localeCompare(b.title));
  for (const t of sorted) out.push(`- ${t.title} (\`${t.id}\`)`);
  return out.join("\n");
}
