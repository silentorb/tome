import type { DatabaseColumnDef } from "./database-view";
import { applyDynamicProperties } from "./dynamic-properties";
import type { RelationshipReadStore } from "./graph-store/relationship-read";
import {
  listRelationshipsFromSource,
  readStoreGetNode,
} from "./graph-store/relationship-read";
import { isTypeTableNode } from "./node-capabilities";
import type { EvalRow } from "./row-sort";
import { loadTableSchemaForDatabase } from "./database-column-defs";
import { storedScalarColumns } from "tome-flatfile";
import { resolveContentPath } from "tome-flatfile";
import { loadRelationshipTypesFromContent } from "tome-flatfile";
import { archiveNodeId, isDeclaredTypeNode, memberSideProjectionTypes } from "tome-flatfile";
import type { Relationship } from "tome-graph-interfaces";
import { CORE_IS_A_KIND_TO_TYPE_PROJECTION } from "tome-graph-interfaces";
import {
  coalescePriorityValue,
  enrichColumnDef,
  enrichColumnDefs,
  isPriorityColumnKey,
} from "./property-enums";
import type { PropertiesSection } from "tome-graph-interfaces";
import { predicateScopedTypeIdsForInstance } from "./predicate-membership";

export type { PropertiesSection } from "tome-graph-interfaces";

const ROW_META_KEYS = new Set(["row_name", "order", "row_index", "number"]);


function titleFromProperties(properties: Record<string, unknown>): string {
  const title = properties.title;
  if (typeof title === "string" && title.trim()) return title.trim();
  return "Untitled";
}

function stringProperty(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function cellsFromConnectionProperties(properties: Record<string, unknown>): Record<string, string> {
  const cells: Record<string, string> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (ROW_META_KEYS.has(key)) continue;
    const text = stringProperty(value);
    if (text !== null) cells[key] = text;
  }
  return cells;
}

function legacyColumnLabel(key: string): string {
  if (isPriorityColumnKey(key)) return "Priority";
  return key
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function normalizePropertyCells(
  cells: Record<string, string>,
  columnDefs: DatabaseColumnDef[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const col of columnDefs) {
    const value =
      cells[col.key] ??
      cells[col.name] ??
      Object.entries(cells).find(([k]) => k.toLowerCase() === col.name.toLowerCase())?.[1];
    if (value !== undefined) {
      out[col.key] = value;
    } else if (isPriorityColumnKey(col.key) || col.enumId === "priority") {
      out[col.key] = coalescePriorityValue(undefined);
    } else if (col.source === "dynamic") {
      out[col.key] = cells[col.key] ?? "";
    }
  }
  return out;
}

function mergeStoredAndDynamicColumnDefs(
  storedColumnDefs: DatabaseColumnDef[],
  dynamicColumnDefs: DatabaseColumnDef[],
  hiddenColumnKeys: Set<string>,
): DatabaseColumnDef[] {
  const dynamicByKey = new Map(dynamicColumnDefs.map((col) => [col.key, col]));
  const merged: DatabaseColumnDef[] = [];

  for (const col of storedColumnDefs) {
    if (hiddenColumnKeys.has(col.key)) continue;
    const dynamic = dynamicByKey.get(col.key);
    if (dynamic) {
      merged.push(dynamic);
      dynamicByKey.delete(col.key);
    } else {
      merged.push(col);
    }
  }

  for (const col of dynamicByKey.values()) {
    merged.push(col);
  }

  return merged;
}

function storedColumnDefsFromTableSchema(databaseId: string): DatabaseColumnDef[] {
  const schema = loadTableSchemaForDatabase(databaseId);
  if (!schema) return [];
  return enrichColumnDefs(
    storedScalarColumns(schema).map((col) =>
      enrichColumnDef({
        key: col.key,
        name: col.name,
        type: col.type,
        ...(col.enumId ? { enumId: col.enumId } : {}),
      }),
    ),
  );
}

/** Build typed-node Properties from IS_A membership scalars and dynamic fields. */
export async function buildPropertiesSection(
  db: RelationshipReadStore,
  nodeId: string,
  contentDir?: string,
): Promise<PropertiesSection | null> {
  const dir = contentDir ?? resolveContentPath();
  const registry = loadRelationshipTypesFromContent(dir);
  // v1: first typing connection when a node has several types. is-a first, then legacy
  // set membership into a declared type node; plain containment (archive, …) never types.
  let setRowEdge: Relationship | null = null;
  const isAConnections = await listRelationshipsFromSource(
    db,
    nodeId,
    CORE_IS_A_KIND_TO_TYPE_PROJECTION,
  );
  if (isAConnections.length > 0) setRowEdge = isAConnections[0]!;
  if (!setRowEdge) {
    // Legacy: declared type nodes first, then any other set except the archive hub.
    let archiveId: string | null = null;
    try {
      archiveId = archiveNodeId(dir);
    } catch {
      archiveId = null;
    }
    let fallback: Relationship | null = null;
    for (const type of memberSideProjectionTypes(registry)) {
      if (type === CORE_IS_A_KIND_TO_TYPE_PROJECTION) continue;
      const connections = await listRelationshipsFromSource(db, nodeId, type);
      const typing = connections.find((c) => isDeclaredTypeNode(c.targetNodeId, dir));
      if (typing) {
        setRowEdge = typing;
        break;
      }
      fallback ??= connections.find((c) => c.targetNodeId !== archiveId) ?? null;
    }
    setRowEdge ??= fallback;
  }

  // Predicate membership decides the hub; set edges are scalar carriers only.
  const predicateHubs = await predicateScopedTypeIdsForInstance(db, nodeId, dir);
  let databaseId: string | null = null;
  const sortedPredicateHubs = predicateHubs.slice().sort((a, b) => a.localeCompare(b));
  for (const hubId of sortedPredicateHubs) {
    if (await isTypeTableNode(db, hubId, dir)) {
      databaseId = hubId;
      break;
    }
  }

  let storedCells: Record<string, string> = {};
  if (databaseId && setRowEdge?.targetNodeId === databaseId) {
    storedCells = cellsFromConnectionProperties(setRowEdge.properties);
  } else if (databaseId && setRowEdge) {
    // Set edge points at a different hub — look for a carrier to the predicate hub.
    const registryProjections = memberSideProjectionTypes(registry);
    for (const type of registryProjections) {
      const connections = await listRelationshipsFromSource(db, nodeId, type);
      const toHub = connections.find((c) => c.targetNodeId === databaseId);
      if (toHub) {
        storedCells = cellsFromConnectionProperties(toHub.properties);
        break;
      }
    }
  } else if (!databaseId) {
    databaseId = setRowEdge?.targetNodeId ?? null;
    storedCells = setRowEdge ? cellsFromConnectionProperties(setRowEdge.properties) : {};
  }

  if (!databaseId) return null;

  const database = await readStoreGetNode(db, databaseId);
  if (!database || !(await isTypeTableNode(db, databaseId, dir))) return null;

  const typeTitle = titleFromProperties(database.properties);

  let storedColumnDefs: DatabaseColumnDef[];
  const tableSchema = loadTableSchemaForDatabase(databaseId);
  if (tableSchema) {
    storedColumnDefs = storedColumnDefsFromTableSchema(databaseId);
  } else {
    const keys = Object.keys(storedCells).sort((a, b) => a.localeCompare(b));
    storedColumnDefs = enrichColumnDefs(
      keys.map((key) =>
        enrichColumnDef({
          key,
          name: legacyColumnLabel(key),
          type: "text",
        }),
      ),
    );
  }

  const node = await db.getNode(nodeId);
  const evalRow: EvalRow = {
    nodeId,
    name: node ? titleFromProperties(node.properties) : "Untitled",
    cells: storedCells,
    rowIndex: 0,
    createdAt: null,
    modifiedAt: null,
  };

  const { rows, dynamicColumnDefs, hiddenColumnKeys } = await applyDynamicProperties(
    db,
    databaseId,
    "",
    [evalRow],
    undefined,
    { contentDir: dir },
  );

  const mergedColumnDefs = mergeStoredAndDynamicColumnDefs(
    storedColumnDefs,
    dynamicColumnDefs,
    hiddenColumnKeys,
  );
  if (mergedColumnDefs.length === 0) return null;

  const enrichedCells = { ...storedCells, ...rows[0]!.cells };
  const cells = normalizePropertyCells(enrichedCells, mergedColumnDefs);
  const columns = mergedColumnDefs.map((col) => col.key);

  return {
    type: "properties",
    databaseId,
    typeTitle,
    columns,
    columnDefs: mergedColumnDefs,
    cells,
  };
}
