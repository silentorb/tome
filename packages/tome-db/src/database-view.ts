import type { Relationship } from "tome-graph-interfaces";
import {
  listSetMemberProjectionPairs,
  listSetMemberRowConnections,
} from "./set-membership";
import { isTypeTableNode } from "./node-capabilities";
import type { EvalRow } from "./row-sort";
import { applyDynamicProperties, listDynamicColumnDefs } from "./dynamic-properties";
import { hydrateRelationCellsForRows, relationFieldSelectsFromColumnDefs, applyRelationFieldsToEvalRows } from "./database-view-relations";
import { buildDatabaseColumnDefs, normalizeRowCells } from "./database-column-defs";
import { resolveContentPath } from "tome-flatfile";
import {
  listMemberPage,
  listMemberPageNodeIds,
  readStoreGetNode,
  type RelationshipReadStore,
} from "./graph-store/relationship-read";
import {
  resolveCustomTabsForNode,
  activeTabName,
  getSectionTabsConfig,
} from "./views/resolve-tabs";
import { loadViewsFromContent } from "tome-flatfile";
import { sortEvalRowsFromViewSorts } from "./views/sort-spec";
import { applySectionColumnOrder, reorderColumnDefs } from "./views/column-order";
import type { TableTabsDetail } from "./views/tabs";
import { ORDER_META_KEYS, setUsesOrderedRelationshipType } from "./ordered-relationships";
import {
  ORDERED_PROPERTY_DEFAULT,
  setRoleRelationshipTypeForNode,
  setRoleProjectionTypesForComposite,
  loadRelationshipTypesFromContent,
  relationshipTypeIdFromTypeOrProjection,
} from "tome-flatfile";
import { perspectiveDisplayLabel } from "./relationship-type-label";
import {
  applyNameFilterAndWindow,
  buildTableRowsWindow,
} from "./table-rows-window";
import {
  explodeTableWindowRequest,
  resolveSqlWindowSorts,
  tableWindowProfilingAttrs,
} from "./table-sql-window";
import {
  membershipEdgesForHits,
  resolveTableSearcher,
  runTableSearchWindow,
} from "./table-search-window";
import {
  ensureDynSortIndexes,
  planDynSortIndexes,
} from "./dynamic-properties/expression-index";
import type {
  DatabaseColumnDef,
  DatabaseRow,
  DatabaseViewDetail,
  TableRowsQuery,
  TableRowsWindow,
  ViewSortSpec,
} from "tome-graph-interfaces";
import {
  withProfilingSpan,
  withProfilingSpanAsync,
  type MemberPageRelationFieldLink,
} from "tome-service-interfaces";
import type { TomeSearchHit } from "tome-interfaces/search";
import { getCompositionForDatabase } from "./table-presentation/load";
import { buildComposedDatabaseView } from "./table-presentation/compose";
import { relationCountSortsFromColumnDefs } from "./member-page-query";
import {
  hostsProjectionSpecForTypeTable,
  listPredicateScopedMemberConnections,
  memberPredicateIdForTypeTable,
  predicateScopedMemberIds,
} from "./predicate-membership";
import { hostsProjectionType } from "tome-ontology";

const ROW_META_KEYS = ORDER_META_KEYS;
const DEFAULT_SET_SECTION_TITLE = "Contents";

export type {
  DatabaseColumnDef,
  DatabaseRow,
  DatabaseViewDetail,
  RelationLink,
} from "tome-graph-interfaces";

function setSectionTitle(contentDir: string, setSidePerspective: string): string {
  const relationshipTypes = loadRelationshipTypesFromContent(contentDir);
  const composite =
    relationshipTypeIdFromTypeOrProjection(relationshipTypes, setSidePerspective) ?? setSidePerspective;
  const label = perspectiveDisplayLabel(relationshipTypes, setSidePerspective, composite);
  return label.trim() ? label : DEFAULT_SET_SECTION_TITLE;
}

function titleFromProperties(properties: Record<string, unknown>): string {
  const title = properties.title;
  if (typeof title === "string" && title.trim()) return title.trim();
  return "Untitled";
}

function isoFromProperties(properties: Record<string, unknown>, key: string): string | null {
  const value = properties[key];
  return typeof value === "string" && value.trim() ? value : null;
}

function stringProperty(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function cellsFromProperties(properties: Record<string, unknown>): Record<string, string> {
  const cells: Record<string, string> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (ROW_META_KEYS.has(key)) continue;
    const text = stringProperty(value);
    if (text !== null) cells[key] = text;
  }
  return cells;
}

function numericOrderValue(raw: unknown, fallback: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  const parsed = Number.parseFloat(String(raw ?? ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function setPerspectives(
  databaseId: string,
  contentDir: string,
): { viewRelationshipType: string; memberSidePerspective: string; setSideProjection: string } {
  const relationshipTypeId = setRoleRelationshipTypeForNode(databaseId, contentDir);
  const registry = loadRelationshipTypesFromContent(contentDir);
  const [setSideProjection, memberSidePerspective] = setRoleProjectionTypesForComposite(
    registry,
    relationshipTypeId,
  );
  return { viewRelationshipType: relationshipTypeId, memberSidePerspective, setSideProjection };
}

function sortsNeedRelationHydration(
  sorts: ViewSortSpec[],
  columnDefs: DatabaseColumnDef[],
): boolean {
  if (sorts.length === 0) return false;
  const relationKeys = new Set(
    columnDefs.filter((def) => def.type === "relation").map((def) => def.key),
  );
  return sorts.some((sort) => relationKeys.has(sort.column));
}

async function evalRowsFromMembershipConnections(
  store: RelationshipReadStore,
  connections: Relationship[],
  ordered: boolean,
): Promise<EvalRow[]> {
  const evalRows: EvalRow[] = [];
  for (const connection of connections) {
    const page = await readStoreGetNode(store, connection.sourceNodeId);
    const name = page ? titleFromProperties(page.properties) : "Untitled";
    const rowIndex = ordered
      ? numericOrderValue(connection.properties[ORDERED_PROPERTY_DEFAULT], evalRows.length)
      : evalRows.length;
    evalRows.push({
      nodeId: connection.sourceNodeId,
      name,
      cells: cellsFromProperties(connection.properties),
      rowIndex,
      createdAt: page ? isoFromProperties(page.properties, "created_at") : null,
      modifiedAt: page ? isoFromProperties(page.properties, "modified_at") : null,
    });
  }
  return evalRows;
}

function predicateMembershipForHub(
  databaseId: string,
  contentDir: string,
): DatabaseViewDetail["predicateMembership"] {
  if (!memberPredicateIdForTypeTable(databaseId, contentDir)) return undefined;
  const hosts = hostsProjectionSpecForTypeTable(databaseId, contentDir);
  if (!hosts) return undefined;
  const registry = loadRelationshipTypesFromContent(contentDir);
  const def = registry.relationshipTypes[hosts.relationshipTypeId];
  const opposite: 0 | 1 = hosts.direction === 0 ? 1 : 0;
  const targetTypeId = def?.endpoints?.[opposite]?.typeId?.trim();
  return {
    projectionType: hostsProjectionType(hosts),
    relationshipTypeId: hosts.relationshipTypeId,
    direction: hosts.direction,
    targetTypeId: targetTypeId || undefined,
  };
}

function finishCustomViewDetail(args: {
  databaseId: string;
  databaseTitle: string;
  contentDir: string;
  viewRelationshipType: string;
  memberSidePerspective: string;
  setSideProjection: string;
  resolved: ReturnType<typeof resolveCustomTabsForNode>;
  tabName: string;
  mergedColumnDefs: DatabaseColumnDef[];
  windowedEvalRows: EvalRow[];
  rowsWindow: DatabaseViewDetail["rowsWindow"];
}): DatabaseViewDetail {
  const {
    databaseId,
    databaseTitle,
    contentDir,
    viewRelationshipType,
    memberSidePerspective,
    setSideProjection,
    resolved,
    tabName,
    mergedColumnDefs,
    windowedEvalRows,
    rowsWindow,
  } = args;

  const defaultColumns =
    mergedColumnDefs.length > 0
      ? mergedColumnDefs.map((c) => c.key)
      : [...new Set(windowedEvalRows.flatMap((r) => Object.keys(r.cells)))].sort((a, b) =>
          a.localeCompare(b),
        );

  const views = loadViewsFromContent(contentDir);
  const { columns: visibleColumns, columnDefs: visibleColumnDefs } = applySectionColumnOrder(
    defaultColumns,
    mergedColumnDefs.length > 0 ? mergedColumnDefs : undefined,
    views,
    databaseId,
    viewRelationshipType,
    resolved.activeDefinition.properties,
  );

  const allColumnDefs =
    mergedColumnDefs.length > 0
      ? reorderColumnDefs(mergedColumnDefs, defaultColumns)
      : undefined;

  const rows: DatabaseRow[] = windowedEvalRows.map((row, index) => ({
    rowIndex: rowsWindow.offset + index,
    nodeId: row.nodeId,
    name: row.name,
    cells: normalizeRowCells(row.cells, mergedColumnDefs),
    relationCells: row.relationCells,
  }));

  const tabs: TableTabsDetail = {
    kind: "custom",
    items: resolved.items,
    activeTabId: resolved.activeTabId,
    customDefinitions: resolved.definitions,
  };

  return {
    id: databaseId,
    title: databaseTitle,
    views: resolved.items.map((tab) => tab.label),
    view: tabName,
    tabs,
    viewRelationshipType,
    memberSidePerspective,
    sectionTitle: setSectionTitle(contentDir, setSideProjection),
    allColumns: defaultColumns,
    columns: visibleColumns,
    rows,
    rowsWindow,
    columnDefs: visibleColumnDefs,
    allColumnDefs,
    predicateMembership: predicateMembershipForHub(databaseId, contentDir),
  };
}

async function buildCustomViewDetail(
  store: RelationshipReadStore,
  databaseId: string,
  databaseTitle: string,
  contentDir: string,
  requestedTabId?: string,
  rowsQuery?: TableRowsQuery,
): Promise<DatabaseViewDetail> {
  const { viewRelationshipType, memberSidePerspective, setSideProjection } = setPerspectives(
    databaseId,
    contentDir,
  );
  const resolved = resolveCustomTabsForNode(
    contentDir,
    databaseId,
    requestedTabId,
    viewRelationshipType,
  );
  const tabName = activeTabName(resolved);
  const ordered = setUsesOrderedRelationshipType(databaseId, contentDir);
  const sorts = rowsQuery?.sorts ?? resolved.activeDefinition.sorts;

  const { dynamicColumnDefs, hiddenColumnKeys } = await listDynamicColumnDefs(
    store,
    databaseId,
    tabName,
    undefined,
    { contentDir },
  );
  const gateColumnDefs = buildDatabaseColumnDefs(
    store,
    databaseId,
    dynamicColumnDefs,
    hiddenColumnKeys,
    { contentDir },
  );

  const plan = explodeTableWindowRequest(store, rowsQuery);
  const windowAttrs = tableWindowProfilingAttrs(plan);

  // Predicate-scoped membership: row identity from member-scope predicate.
  const scopedMemberIds = await predicateScopedMemberIds(store, databaseId, contentDir);
  if (scopedMemberIds) {
    let relationships = await listPredicateScopedMemberConnections(
      store,
      databaseId,
      scopedMemberIds,
      contentDir,
    );

    if (plan.searchQuery) {
      const scopeIds = new Set(scopedMemberIds);
      const { hits, rowsWindow } = await runTableSearchWindow(
        resolveTableSearcher(store),
        rowsQuery,
        scopeIds,
        windowAttrs,
      );
      const hitOrder = new Map(hits.map((h, i) => [h.id, i]));
      relationships = relationships
        .filter((r) => hitOrder.has(r.sourceNodeId))
        .sort(
          (a, b) =>
            (hitOrder.get(a.sourceNodeId) ?? 0) - (hitOrder.get(b.sourceNodeId) ?? 0),
        );
      const evalRows = await evalRowsFromMembershipConnections(store, relationships, ordered);
      const {
        rows: enrichedRows,
        dynamicColumnDefs: enrichDynDefs,
        hiddenColumnKeys: enrichHidden,
      } = await applyDynamicProperties(store, databaseId, tabName, evalRows, undefined, {
        contentDir,
      });
      const mergedColumnDefs = buildDatabaseColumnDefs(
        store,
        databaseId,
        enrichDynDefs,
        enrichHidden,
        { contentDir },
      );
      await hydrateRelationCellsForRows(
        store,
        databaseId,
        mergedColumnDefs,
        enrichedRows,
        contentDir,
      );
      return finishCustomViewDetail({
        databaseId,
        databaseTitle,
        contentDir,
        viewRelationshipType,
        memberSidePerspective,
        setSideProjection,
        resolved,
        tabName,
        mergedColumnDefs,
        windowedEvalRows: enrichedRows,
        rowsWindow,
      });
    }

    const evalRows = await evalRowsFromMembershipConnections(store, relationships, ordered);
    const {
      rows: enrichedRows,
      dynamicColumnDefs: enrichDynDefs,
      hiddenColumnKeys: enrichHidden,
    } = await applyDynamicProperties(store, databaseId, tabName, evalRows, undefined, {
      contentDir,
    });
    const mergedColumnDefs = buildDatabaseColumnDefs(
      store,
      databaseId,
      enrichDynDefs,
      enrichHidden,
      { contentDir },
    );
    const q = rowsQuery?.q?.trim() ?? "";
    const hydrateBeforeSort = !q && sortsNeedRelationHydration(sorts, mergedColumnDefs);
    if (hydrateBeforeSort) {
      await hydrateRelationCellsForRows(
        store,
        databaseId,
        mergedColumnDefs,
        enrichedRows,
        contentDir,
      );
    }
    const sorted = q ? enrichedRows : sortEvalRowsFromViewSorts(enrichedRows, sorts);
    const { rows: windowedEvalRows, rowsWindow } = applyNameFilterAndWindow(
      sorted,
      rowsQuery,
      (row) => row.name,
    );
    if (!hydrateBeforeSort) {
      await hydrateRelationCellsForRows(
        store,
        databaseId,
        mergedColumnDefs,
        windowedEvalRows,
        contentDir,
      );
    }
    return finishCustomViewDetail({
      databaseId,
      databaseTitle,
      contentDir,
      viewRelationshipType,
      memberSidePerspective,
      setSideProjection,
      resolved,
      tabName,
      mergedColumnDefs,
      windowedEvalRows,
      rowsWindow,
    });
  }

  if (plan.backend === "sql") {
    const projections = listSetMemberProjectionPairs(contentDir, databaseId);
    const relationFields = relationFieldSelectsFromColumnDefs(gateColumnDefs, contentDir);

    let searchHits:
      | { hits: TomeSearchHit[]; rowsWindow: TableRowsWindow }
      | undefined;
    if (plan.searchQuery) {
      const scopeIds = await withProfilingSpanAsync(
        "table.search.scopeIds",
        "INTERNAL",
        windowAttrs,
        () => listMemberPageNodeIds(store, databaseId, { projections }),
      );
      const { hits, rowsWindow } = await runTableSearchWindow(
        resolveTableSearcher(store),
        rowsQuery,
        new Set(scopeIds),
        windowAttrs,
      );
      searchHits = { hits, rowsWindow };
    }

    let relationships: Relationship[];
    let relationFieldsByRow: Record<string, MemberPageRelationFieldLink[]>[] | undefined;
    let rowsWindow: TableRowsWindow;
    let fieldsByMember: Map<string, Record<string, MemberPageRelationFieldLink[]>> | undefined;

    if (searchHits) {
      const hitIds = searchHits.hits.map((h) => h.id);
      const memberResult = await listMemberPage(store, databaseId, {
        projections,
        memberIds: hitIds,
        relationFields: relationFields.length > 0 ? relationFields : undefined,
      });
      fieldsByMember = new Map();
      if (memberResult.relationFieldsByRow) {
        for (let i = 0; i < memberResult.relationships.length; i++) {
          const edge = memberResult.relationships[i]!;
          fieldsByMember.set(edge.sourceNodeId, memberResult.relationFieldsByRow[i] ?? {});
        }
      }
      relationships = membershipEdgesForHits(memberResult.relationships, searchHits.hits);
      relationFieldsByRow = undefined;
      rowsWindow = searchHits.rowsWindow;
    } else {
      const { sorts: windowSorts } = resolveSqlWindowSorts(
        store,
        databaseId,
        sorts,
        gateColumnDefs,
        contentDir,
      );
      const dynKeys = new Set(
        gateColumnDefs.filter((def) => def.source === "dynamic").map((def) => def.key),
      );
      const dynPlans =
        windowSorts.length > 0
          ? planDynSortIndexes(store, databaseId, windowSorts, dynKeys, contentDir) ?? []
          : [];
      const expressionIndexSorts =
        dynPlans.length > 0
          ? await ensureDynSortIndexes(store, databaseId, dynPlans, contentDir)
          : undefined;
      const memberResult = await listMemberPage(store, databaseId, {
        projections,
        sorts: windowSorts.length > 0 ? windowSorts : undefined,
        relationCounts:
          windowSorts.length > 0
            ? relationCountSortsFromColumnDefs(windowSorts, gateColumnDefs, contentDir)
            : undefined,
        expressionIndexSorts,
        relationFields: relationFields.length > 0 ? relationFields : undefined,
        intrinsicSequence: ordered,
        limit: plan.limit,
        offset: plan.offset,
      });
      relationships = memberResult.relationships;
      relationFieldsByRow = memberResult.relationFieldsByRow;
      rowsWindow = buildTableRowsWindow(plan.offset, plan.limit, memberResult.total);
    }

    const evalRows = await evalRowsFromMembershipConnections(store, relationships, ordered);
    if (fieldsByMember) {
      applyRelationFieldsToEvalRows(
        evalRows,
        relationships.map((edge) => fieldsByMember!.get(edge.sourceNodeId) ?? {}),
      );
    } else {
      applyRelationFieldsToEvalRows(evalRows, relationFieldsByRow);
    }
    const {
      rows: enrichedRows,
      dynamicColumnDefs: enrichDynDefs,
      hiddenColumnKeys: enrichHidden,
    } = await applyDynamicProperties(store, databaseId, tabName, evalRows, undefined, { contentDir });
    const mergedColumnDefs = buildDatabaseColumnDefs(
      store,
      databaseId,
      enrichDynDefs,
      enrichHidden,
      { contentDir },
    );
    if (relationFields.length === 0) {
      await hydrateRelationCellsForRows(store, databaseId, mergedColumnDefs, enrichedRows, contentDir);
    }

    return finishCustomViewDetail({
      databaseId,
      databaseTitle,
      contentDir,
      viewRelationshipType,
      memberSidePerspective,
      setSideProjection,
      resolved,
      tabName,
      mergedColumnDefs,
      windowedEvalRows: enrichedRows,
      rowsWindow,
    });
  }

  const incoming = await listSetMemberRowConnections(store, databaseId, contentDir);
  const evalRows = await evalRowsFromMembershipConnections(store, incoming, ordered);
  const { rows: enrichedRows, dynamicColumnDefs: enrichDynDefs, hiddenColumnKeys: enrichHidden } =
    await applyDynamicProperties(store, databaseId, tabName, evalRows, undefined, { contentDir });

  const mergedColumnDefs = buildDatabaseColumnDefs(
    store,
    databaseId,
    enrichDynDefs,
    enrichHidden,
    { contentDir },
  );

  const q = rowsQuery?.q?.trim() ?? "";
  const hydrateBeforeSort = !q && sortsNeedRelationHydration(sorts, mergedColumnDefs);

  if (hydrateBeforeSort) {
    await hydrateRelationCellsForRows(store, databaseId, mergedColumnDefs, enrichedRows, contentDir);
  }

  const sorted = q ? enrichedRows : sortEvalRowsFromViewSorts(enrichedRows, sorts);
  const { rows: windowedEvalRows, rowsWindow } = applyNameFilterAndWindow(
    sorted,
    rowsQuery,
    (row) => row.name,
  );

  if (!hydrateBeforeSort) {
    await hydrateRelationCellsForRows(store, databaseId, mergedColumnDefs, windowedEvalRows, contentDir);
  }

  return finishCustomViewDetail({
    databaseId,
    databaseTitle,
    contentDir,
    viewRelationshipType,
    memberSidePerspective,
    setSideProjection,
    resolved,
    tabName,
    mergedColumnDefs,
    windowedEvalRows,
    rowsWindow,
  });
}

/** Build a database table view from set edges and linked page titles. */
export async function getDatabaseViewDetail(
  store: RelationshipReadStore,
  databaseId: string,
  requestedTabId?: string,
  contentDir?: string,
  rowsQuery?: TableRowsQuery,
): Promise<DatabaseViewDetail | null> {
  const database = await readStoreGetNode(store, databaseId);
  const dir = contentDir ?? resolveContentPath();
  if (!database || !await isTypeTableNode(store, databaseId, dir)) return null;

  const title = titleFromProperties(database.properties);
  const views = loadViewsFromContent(dir);
  const sectionKey = setRoleRelationshipTypeForNode(databaseId, dir);
  const sectionConfig = getSectionTabsConfig(views, databaseId, sectionKey);

  if (sectionConfig?.kind === "generated") {
    const composition = getCompositionForDatabase(databaseId, dir);
    if (!composition) return null;
    return buildComposedDatabaseView(store, composition, requestedTabId, dir, rowsQuery);
  }

  return await buildCustomViewDetail(store, databaseId, title, dir, requestedTabId, rowsQuery);
}
