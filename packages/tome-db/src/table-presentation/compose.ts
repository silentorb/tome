import type { RelationshipReadStore } from "../graph-store/relationship-read";
import {
  listComposedGroupHeaders,
  listRelationshipsFromSource,
  listMemberPage,
  listMemberPageNodeIds,
  listDistinctSetMemberScopeIds,
  readStoreGetNode,
} from "../graph-store/relationship-read";
import { SET_TRAIT, typesWithTrait } from "tome-ontology";
import {
  isOrderedTraitComposite,
  loadRelationshipRuntimeFromContent,
  loadRelationshipTypesFromContent,
  loadViewsFromContent,
  memberSideProjectionType,
  ORDERED_PROPERTY_DEFAULT,
  resolveContentPath,
  setRoleRelationshipTypeForNode,
  setRoleProjectionTypesForComposite,
} from "tome-flatfile";
import { applyDynamicProperties, listDynamicColumnDefs } from "../dynamic-properties";
import {
  ensureDynSortIndexes,
  planDynSortIndexes,
} from "../dynamic-properties/expression-index";
import { hydrateRelationCellsForRows, relationFieldSelectsFromColumnDefs, applyRelationFieldsToEvalRows } from "../database-view-relations";
import { relationCountSortsFromColumnDefs } from "../member-page-query";
import { buildDatabaseColumnDefs, normalizeRowCells } from "../database-column-defs";
import type { EvalRow } from "../row-sort";
import { applySectionColumnOrder } from "../views/column-order";
import { resolveGeneratedTabsFromScopes } from "../views/resolve-tabs";
import { perspectiveDisplayLabel } from "../relationship-type-label";
import {
  listSetMemberProjectionPairs,
  listSetMemberRowConnections,
} from "../set-membership";
import {
  applyNameFilterAndWindow,
  buildTableRowsWindow,
} from "../table-rows-window";
import {
  explodeTableWindowRequest,
  resolveSqlWindowSorts,
  tableWindowProfilingAttrs,
} from "../table-sql-window";
import {
  membershipEdgesForHits,
  resolveTableSearcher,
  runTableSearchWindow,
} from "../table-search-window";
import { withProfilingSpan, withProfilingSpanAsync } from "tome-service-interfaces";
import { UNASSIGNED_SCOPE_ID } from "tome-graph-interfaces";
import type {
  DatabaseRow,
  DatabaseViewDetail,
  Relationship,
  RelationScopeTab,
  TablePresentationComposition,
  TableRowsQuery,
} from "tome-graph-interfaces";
import type { MemberPageQuery, MemberPageRelationFieldLink } from "tome-service-interfaces";
import { memberLinkPerspective, numericSortKey, titleFromProperties } from "./helpers";
import { discoverRelationScopes, memberMatchesScope } from "./relation-scope-tabs";
import {
  buildRelationGroups,
  buildRelationGroupsFromHeaders,
  groupsForScope,
  resolveMemberGroupId,
  windowRelationGroups,
  type GroupHeader,
} from "./relation-groups";
import { loadSemanticRelatedPathContext } from "../semantic-related-ids";
import {
  memberPageGroupsQuery,
  memberPageScopeFilter,
  scopeProjections,
  sequenceProjectionType,
  unassignedScopeTitle,
} from "./member-page-layers";

function stringProperty(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function cellsFromProperties(properties: Record<string, unknown>): Record<string, string> {
  const cells: Record<string, string> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (key === ORDERED_PROPERTY_DEFAULT || key === "ordinal" || key === "row_name") continue;
    const text = stringProperty(value);
    if (text !== null) cells[key] = text;
  }
  return cells;
}

function excludedKeys(composition: TablePresentationComposition): Set<string> {
  const keys = new Set<string>(composition.excludeColumnKeys ?? []);
  for (const key of composition.scope?.excludeColumnKeys ?? []) keys.add(key);
  for (const key of composition.groups?.excludeColumnKeys ?? []) keys.add(key);
  for (const key of composition.sequence?.excludeColumnKeys ?? []) keys.add(key);
  return keys;
}

function orderedSetMemberProjectionTypes(contentDir: string): string[] {
  const runtime = loadRelationshipRuntimeFromContent(contentDir);
  const registry = loadRelationshipTypesFromContent(contentDir);
  return typesWithTrait(runtime, SET_TRAIT)
    .filter((composite) => isOrderedTraitComposite(registry, composite))
    .map((composite) => memberSideProjectionType(registry, composite));
}

/** `order` on the member's first edge of the given projection type (nulls sort last). */
async function sequenceEdgeOrder(
  db: RelationshipReadStore,
  memberId: string,
  projectionType: string,
): Promise<number> {
  for (const edge of await listRelationshipsFromSource(db, memberId, projectionType)) {
    const value = numericSortKey(edge.properties[ORDERED_PROPERTY_DEFAULT], Number.NaN);
    if (Number.isFinite(value)) return value;
  }
  return Number.MAX_SAFE_INTEGER;
}

async function evalRowsFromMembership(
  db: RelationshipReadStore,
  connections: Relationship[],
  reorder: boolean,
  sequenceProjection?: string,
): Promise<EvalRow[]> {
  const evalRows: EvalRow[] = [];
  let fallbackOrder = 0;
  for (const connection of connections) {
    const memberId = connection.sourceNodeId;
    const page = await db.getNode(memberId);
    fallbackOrder += 10;
    const rowIndex = !reorder
      ? evalRows.length
      : sequenceProjection
        ? await sequenceEdgeOrder(db, memberId, sequenceProjection)
        : numericSortKey(connection.properties[ORDERED_PROPERTY_DEFAULT], fallbackOrder);
    evalRows.push({
      nodeId: memberId,
      name: page ? titleFromProperties(page.properties) : "Untitled",
      cells: cellsFromProperties(connection.properties),
      rowIndex,
      createdAt: null,
      modifiedAt: null,
    });
  }
  if (reorder) {
    evalRows.sort((a, b) => {
      if (a.rowIndex !== b.rowIndex) return a.rowIndex - b.rowIndex;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
  }
  return evalRows;
}

async function finishComposedView(args: {
  db: RelationshipReadStore;
  composition: TablePresentationComposition;
  databaseId: string;
  databaseTitle: string;
  dir: string;
  relationshipTypeId: string;
  memberSidePerspective: string;
  sectionLabel: string;
  tabs: DatabaseViewDetail["tabs"];
  activeScopeId: string | undefined;
  evalRows: EvalRow[];
  rowsWindow: DatabaseViewDetail["rowsWindow"];
  memberGroupIds?: Map<string, string | null>;
  groupHeaders?: GroupHeader[];
  /** When true, relation cells were selected in window SQL — skip TypeScript hydrate. */
  relationFieldsFromSql?: boolean;
}): Promise<DatabaseViewDetail> {
  const {
    db,
    composition,
    databaseId,
    databaseTitle,
    dir,
    relationshipTypeId,
    memberSidePerspective,
    sectionLabel,
    tabs,
    activeScopeId,
    evalRows,
    rowsWindow,
    memberGroupIds,
    groupHeaders,
    relationFieldsFromSql,
  } = args;

  const { rows: enrichedRows, dynamicColumnDefs, hiddenColumnKeys } = await applyDynamicProperties(
    db,
    databaseId,
    "default",
    evalRows,
    undefined,
    { contentDir: dir },
  );

  const excludeKeys = excludedKeys(composition);
  const mergedColumnDefs = buildDatabaseColumnDefs(
    db,
    databaseId,
    dynamicColumnDefs,
    hiddenColumnKeys,
    { excludeKeys, contentDir: dir },
  );

  const defaultColumns =
    mergedColumnDefs.length > 0
      ? mergedColumnDefs.map((col) => col.key)
      : [...new Set(enrichedRows.flatMap((r) => Object.keys(r.cells)))].sort((a, b) =>
          a.localeCompare(b),
        );

  const views = loadViewsFromContent(dir);
  const { columns, columnDefs } = applySectionColumnOrder(
    defaultColumns,
    mergedColumnDefs.length > 0 ? mergedColumnDefs : undefined,
    views,
    databaseId,
    relationshipTypeId,
  );

  if (!relationFieldsFromSql) {
    await hydrateRelationCellsForRows(db, databaseId, mergedColumnDefs, enrichedRows, dir);
  }

  const windowedRows: DatabaseRow[] = enrichedRows.map((row, index) => ({
    rowIndex: rowsWindow.offset + index,
    nodeId: row.nodeId,
    name: row.name,
    cells: normalizeRowCells(row.cells, mergedColumnDefs),
    relationCells: row.relationCells,
  }));

  let groups = undefined as DatabaseViewDetail["groups"];
  if (composition.groups) {
    const includeEmpty = !rowsWindow.hasMore && rowsWindow.offset === 0;
    if (groupHeaders && memberGroupIds) {
      const fullGroups = buildRelationGroupsFromHeaders(
        groupHeaders,
        composition.groups,
        windowedRows,
        memberGroupIds,
      );
      groups = windowRelationGroups(fullGroups, windowedRows, includeEmpty);
    }
  }

  const presentation: DatabaseViewDetail["presentation"] = {
    compositionId: composition.id,
    scopeId: activeScopeId,
    sequenced: Boolean(composition.sequence),
  };
  if (composition.scope?.memberToScopeComposite && activeScopeId !== UNASSIGNED_SCOPE_ID) {
    // Via-groups scopes: new rows join the scope through their group; the direct member → scope
    // edge is only for rows outside any group.
    presentation.scopeRelationType = memberLinkPerspective(
      databaseId,
      composition.scope.memberToScopeComposite,
      dir,
      `table-presentation "${composition.id}" scope`,
    );
    if (composition.scope.viaGroups) presentation.scopeViaGroups = true;
  }
  if (composition.groups) {
    presentation.groupCompositeType = composition.groups.memberToGroupComposite;
    presentation.groupRelationType = memberLinkPerspective(
      databaseId,
      composition.groups.memberToGroupComposite,
      dir,
      `table-presentation "${composition.id}" groups`,
    );
  }

  const activeLabel =
    tabs.items.find((item) => item.id === tabs.activeTabId)?.label ?? tabs.activeTabId;

  return {
    id: databaseId,
    title: databaseTitle,
    views: tabs.items.map((item) => item.label),
    view: activeLabel || "default",
    tabs,
    viewRelationshipType: relationshipTypeId,
    memberSidePerspective,
    sectionTitle: sectionLabel.trim() ? sectionLabel : "Contents",
    allColumns: defaultColumns,
    columns,
    rows: windowedRows,
    rowsWindow,
    columnDefs,
    allColumnDefs: mergedColumnDefs.length > 0 ? mergedColumnDefs : undefined,
    groups,
    presentation,
  };
}

async function buildComposedDatabaseViewSql(
  db: RelationshipReadStore,
  composition: TablePresentationComposition,
  requestedTabId: string | undefined,
  dir: string,
  rowsQuery: TableRowsQuery | undefined,
  databaseId: string,
  databaseTitle: string,
  relationshipTypeId: string,
  memberSidePerspective: string,
  sectionLabel: string,
): Promise<DatabaseViewDetail> {
  const plan = explodeTableWindowRequest(db, rowsQuery);
  const windowAttrs = tableWindowProfilingAttrs(plan);
  const projections = listSetMemberProjectionPairs(dir, databaseId);
  const { offset, limit } = plan;

  let activeScopeId: string | undefined;
  let tabs: DatabaseViewDetail["tabs"];

  const scopeSource = scopeProjections(composition, databaseId, dir);
  if (composition.scope && scopeSource) {
    const scopeRows = await listDistinctSetMemberScopeIds(db, databaseId, {
      projections,
      scopeProjectionType: scopeSource.scopeProjectionType,
      ...(scopeSource.viaGroupProjectionType
        ? { viaGroupProjectionType: scopeSource.viaGroupProjectionType }
        : {}),
      ...(scopeSource.directProjectionType
        ? { directProjectionType: scopeSource.directProjectionType }
        : {}),
      scopeOrderProjectionTypes: orderedSetMemberProjectionTypes(dir),
      ...(composition.scope.sortProperty
        ? { scopeSortProperty: composition.scope.sortProperty }
        : {}),
    });
    const scopes: RelationScopeTab[] = scopeRows.map((row) => ({
      id: row.id,
      name: row.title,
    }));
    if (scopeSource.viaGroupProjectionType) {
      const unassigned = await listMemberPage(db, databaseId, {
        projections,
        scope: memberPageScopeFilter(composition, databaseId, dir, UNASSIGNED_SCOPE_ID),
        limit: 1,
        offset: 0,
      });
      if (unassigned.total > 0) {
        scopes.push({ id: UNASSIGNED_SCOPE_ID, name: unassignedScopeTitle(composition) });
      }
    }
    tabs = resolveGeneratedTabsFromScopes(scopes, requestedTabId);
    activeScopeId = tabs.activeTabId || undefined;
  } else {
    tabs = {
      kind: "generated",
      items: [],
      activeTabId: "",
    };
  }

  const scopeFilter = memberPageScopeFilter(composition, databaseId, dir, activeScopeId);
  const groupsQuery = memberPageGroupsQuery(
    composition,
    databaseId,
    dir,
    projections,
    activeScopeId,
  );

  const excludeKeys = excludedKeys(composition);
  const { dynamicColumnDefs, hiddenColumnKeys } = await listDynamicColumnDefs(
    db,
    databaseId,
    "default",
    undefined,
    { contentDir: dir },
  );
  const gateColumnDefs = buildDatabaseColumnDefs(
    db,
    databaseId,
    dynamicColumnDefs,
    new Set([...hiddenColumnKeys, ...excludeKeys]),
    {
      excludeKeys,
      contentDir: dir,
    },
  );
  const relationFields = relationFieldSelectsFromColumnDefs(gateColumnDefs, dir);
  const rawSorts = rowsQuery?.sorts ?? [];
  const { sorts } = resolveSqlWindowSorts(
    db,
    databaseId,
    rawSorts,
    gateColumnDefs,
    dir,
  );
  const dynKeys = new Set(
    gateColumnDefs.filter((def) => def.source === "dynamic").map((def) => def.key),
  );
  const dynPlans =
    sorts.length > 0
      ? planDynSortIndexes(db, databaseId, sorts, dynKeys, dir) ?? []
      : [];
  const expressionIndexSorts =
    dynPlans.length > 0
      ? await ensureDynSortIndexes(db, databaseId, dynPlans, dir)
      : undefined;

  const memberPageQuery: MemberPageQuery = {
    projections,
    scope: scopeFilter,
    groups: groupsQuery,
    sorts: sorts.length > 0 ? sorts : undefined,
    relationCounts:
      sorts.length > 0
        ? relationCountSortsFromColumnDefs(sorts, gateColumnDefs, dir)
        : undefined,
    expressionIndexSorts,
    intrinsicSequence: Boolean(composition.sequence),
    sequenceProjectionType: sequenceProjectionType(composition, databaseId, dir),
    relationFields: relationFields.length > 0 ? relationFields : undefined,
    limit,
    offset,
  };

  let relationships: Relationship[];
  let groupIds: (string | null)[];
  let rowsWindow: ReturnType<typeof buildTableRowsWindow>;
  let relationFieldsByRow: Record<string, MemberPageRelationFieldLink[]>[] | undefined;

  if (plan.searchQuery) {
    const scopeIds = await withProfilingSpanAsync(
      "table.search.scopeIds",
      "INTERNAL",
      windowAttrs,
      () => listMemberPageNodeIds(db, databaseId, memberPageQuery),
    );
    const { hits, rowsWindow: searchWindow } = await runTableSearchWindow(
      resolveTableSearcher(db),
      rowsQuery,
      new Set(scopeIds),
      windowAttrs,
    );
    const hitIds = hits.map((h) => h.id);
    const hydrated = await listMemberPage(db, databaseId, {
      ...memberPageQuery,
      memberIds: hitIds,
      limit: null,
      offset: 0,
    });
    relationships = membershipEdgesForHits(hydrated.relationships, hits);
    if (groupsQuery) {
      const groupByMember = new Map<string, string | null>();
      for (let i = 0; i < hydrated.relationships.length; i++) {
        groupByMember.set(
          hydrated.relationships[i]!.sourceNodeId,
          hydrated.groupIds?.[i] ?? null,
        );
      }
      groupIds = relationships.map((edge) => groupByMember.get(edge.sourceNodeId) ?? null);
    } else {
      groupIds = [];
    }
    if (hydrated.relationFieldsByRow) {
      const fieldsByMember = new Map<string, Record<string, MemberPageRelationFieldLink[]>>();
      for (let i = 0; i < hydrated.relationships.length; i++) {
        fieldsByMember.set(
          hydrated.relationships[i]!.sourceNodeId,
          hydrated.relationFieldsByRow[i] ?? {},
        );
      }
      relationFieldsByRow = relationships.map(
        (edge) => fieldsByMember.get(edge.sourceNodeId) ?? {},
      );
    }
    rowsWindow = searchWindow;
  } else {
    const windowed = await listMemberPage(db, databaseId, memberPageQuery);
    relationships = windowed.relationships;
    groupIds = windowed.groupIds ?? [];
    relationFieldsByRow = windowed.relationFieldsByRow;
    rowsWindow = buildTableRowsWindow(offset, limit, windowed.total);
  }

  const evalRows = await evalRowsFromMembership(db, relationships, false);
  applyRelationFieldsToEvalRows(evalRows, relationFieldsByRow);

  let memberGroupIds: Map<string, string | null> | undefined;
  let groupHeaders: GroupHeader[] | undefined;
  if (composition.groups && groupsQuery) {
    memberGroupIds = new Map();
    for (let i = 0; i < relationships.length; i++) {
      const edge = relationships[i]!;
      memberGroupIds.set(edge.sourceNodeId, groupIds[i] ?? null);
    }
    const headerRows = await listComposedGroupHeaders(db, {
      groupTypeDatabaseId: groupsQuery.groupTypeDatabaseId,
      groupSetProjections: groupsQuery.groupSetProjections,
      groupToScopeProjectionType: groupsQuery.groupToScopeProjectionType,
      scopeNodeId: groupsQuery.scopeNodeId,
    });
    groupHeaders = headerRows.map((row) => ({
      id: row.id,
      title: row.title,
      sortKey: row.sortKey,
    }));
  }

  return await finishComposedView({
    db,
    composition,
    databaseId,
    databaseTitle,
    dir,
    relationshipTypeId,
    memberSidePerspective,
    sectionLabel,
    tabs,
    activeScopeId,
    evalRows,
    rowsWindow,
    memberGroupIds,
    groupHeaders,
    relationFieldsFromSql: relationFields.length > 0,
  });
}

async function buildComposedDatabaseViewLegacy(
  db: RelationshipReadStore,
  composition: TablePresentationComposition,
  requestedTabId: string | undefined,
  dir: string,
  rowsQuery: TableRowsQuery | undefined,
  databaseId: string,
  databaseTitle: string,
  relationshipTypeId: string,
  memberSidePerspective: string,
  sectionLabel: string,
): Promise<DatabaseViewDetail> {
  const incoming = await listSetMemberRowConnections(db, databaseId, dir);

  let activeScopeId: string | undefined;
  let tabs: DatabaseViewDetail["tabs"];
  const pathContext =
    composition.scope || composition.groups
      ? loadSemanticRelatedPathContext(dir)
      : undefined;

  if (composition.scope) {
    const scopes = await discoverRelationScopes(
      db,
      databaseId,
      composition,
      dir,
      pathContext,
    );
    tabs = resolveGeneratedTabsFromScopes(scopes, requestedTabId);
    activeScopeId = tabs.activeTabId || undefined;
  } else {
    tabs = {
      kind: "generated",
      items: [],
      activeTabId: "",
    };
  }

  const scopedConnections: Relationship[] = [];
  for (const connection of incoming) {
    const memberId = connection.sourceNodeId;
    if (
      composition.scope &&
      activeScopeId &&
      pathContext &&
      !(await memberMatchesScope(
        db,
        memberId,
        composition,
        activeScopeId,
        databaseId,
        pathContext,
      ))
    ) {
      continue;
    }
    scopedConnections.push(connection);
  }

  const evalRows = await evalRowsFromMembership(
    db,
    scopedConnections,
    Boolean(composition.sequence),
    sequenceProjectionType(composition, databaseId, dir),
  );

  const { rows: enrichedRows, dynamicColumnDefs, hiddenColumnKeys } = await applyDynamicProperties(
    db,
    databaseId,
    "default",
    evalRows,
    undefined,
    { contentDir: dir },
  );

  const excludeKeys = excludedKeys(composition);
  const mergedColumnDefs = buildDatabaseColumnDefs(
    db,
    databaseId,
    dynamicColumnDefs,
    hiddenColumnKeys,
    { excludeKeys, contentDir: dir },
  );

  const defaultColumns =
    mergedColumnDefs.length > 0
      ? mergedColumnDefs.map((col) => col.key)
      : [...new Set(enrichedRows.flatMap((r) => Object.keys(r.cells)))].sort((a, b) =>
          a.localeCompare(b),
        );

  const views = loadViewsFromContent(dir);
  const { columns, columnDefs } = applySectionColumnOrder(
    defaultColumns,
    mergedColumnDefs.length > 0 ? mergedColumnDefs : undefined,
    views,
    databaseId,
    relationshipTypeId,
  );

  const databaseRows: DatabaseRow[] = enrichedRows.map((row, index) => ({
    rowIndex: index,
    nodeId: row.nodeId,
    name: row.name,
    cells: normalizeRowCells(row.cells, mergedColumnDefs),
  }));

  let groups = undefined as DatabaseViewDetail["groups"];
  let memberGroupIds = new Map<string, string | null>();

  if (composition.groups && pathContext) {
    const headers = await groupsForScope(
      db,
      composition.groups,
      activeScopeId,
      dir,
      pathContext,
    );
    for (const row of databaseRows) {
      memberGroupIds.set(
        row.nodeId,
        await resolveMemberGroupId(
          db,
          composition.groups,
          row.nodeId,
          headers,
          databaseId,
          pathContext,
        ),
      );
    }
    groups = await buildRelationGroups(
      db,
      composition.groups,
      activeScopeId,
      databaseRows,
      memberGroupIds,
      dir,
      pathContext,
    );
  }

  type FlatNamed = DatabaseRow & { groupId?: string; groupTitle?: string };
  const flatForWindow: FlatNamed[] = [];
  if (groups) {
    for (const group of groups) {
      for (const row of group.rows) {
        flatForWindow.push({ ...row, groupId: group.groupId, groupTitle: group.title });
      }
    }
  } else {
    flatForWindow.push(...databaseRows);
  }

  const { rows: windowedFlat, rowsWindow } = applyNameFilterAndWindow(
    flatForWindow,
    rowsQuery,
    (row) => row.name,
  );

  const windowEvalRows: EvalRow[] = windowedFlat.map((row) => ({
    nodeId: row.nodeId,
    name: row.name,
    cells: row.cells,
    rowIndex: row.rowIndex,
    createdAt: null,
    modifiedAt: null,
  }));
  await hydrateRelationCellsForRows(db, databaseId, mergedColumnDefs, windowEvalRows, dir);
  const hydratedById = new Map(windowEvalRows.map((row) => [row.nodeId, row]));

  const windowedRows: DatabaseRow[] = windowedFlat.map((row, index) => {
    const hydrated = hydratedById.get(row.nodeId);
    return {
      rowIndex: rowsWindow.offset + index,
      nodeId: row.nodeId,
      name: row.name,
      cells: hydrated
        ? normalizeRowCells(hydrated.cells, mergedColumnDefs)
        : row.cells,
      relationCells: hydrated?.relationCells,
    };
  });

  if (groups) {
    const includeEmpty = !rowsWindow.hasMore && rowsWindow.offset === 0;
    groups = windowRelationGroups(groups, windowedRows, includeEmpty);
  }

  const presentation: DatabaseViewDetail["presentation"] = {
    compositionId: composition.id,
    scopeId: activeScopeId,
    sequenced: Boolean(composition.sequence),
  };
  if (composition.scope?.memberToScopeComposite && activeScopeId !== UNASSIGNED_SCOPE_ID) {
    // Via-groups scopes: new rows join the scope through their group; the direct member → scope
    // edge is only for rows outside any group.
    presentation.scopeRelationType = memberLinkPerspective(
      databaseId,
      composition.scope.memberToScopeComposite,
      dir,
      `table-presentation "${composition.id}" scope`,
    );
    if (composition.scope.viaGroups) presentation.scopeViaGroups = true;
  }
  if (composition.groups) {
    presentation.groupCompositeType = composition.groups.memberToGroupComposite;
    presentation.groupRelationType = memberLinkPerspective(
      databaseId,
      composition.groups.memberToGroupComposite,
      dir,
      `table-presentation "${composition.id}" groups`,
    );
  }

  const activeLabel =
    tabs.items.find((item) => item.id === tabs.activeTabId)?.label ?? tabs.activeTabId;

  return {
    id: databaseId,
    title: databaseTitle,
    views: tabs.items.map((item) => item.label),
    view: activeLabel || "default",
    tabs,
    viewRelationshipType: relationshipTypeId,
    memberSidePerspective,
    sectionTitle: sectionLabel.trim() ? sectionLabel : "Contents",
    allColumns: defaultColumns,
    columns,
    rows: windowedRows,
    rowsWindow,
    columnDefs,
    allColumnDefs: mergedColumnDefs.length > 0 ? mergedColumnDefs : undefined,
    groups,
    presentation,
  };
}

/**
 * Build a database Items view with optional relation-scope tabs, relation groups,
 * and reorder presentation layers.
 */
export async function buildComposedDatabaseView(
  db: RelationshipReadStore,
  composition: TablePresentationComposition,
  requestedTabId?: string,
  contentDir?: string,
  rowsQuery?: TableRowsQuery,
): Promise<DatabaseViewDetail | null> {
  const dir = contentDir ?? resolveContentPath();
  const database = await readStoreGetNode(db, composition.typeDatabaseId);
  if (!database) return null;

  const databaseId = composition.typeDatabaseId;
  const relationshipTypeId = setRoleRelationshipTypeForNode(databaseId, dir);
  const relationshipTypes = loadRelationshipTypesFromContent(dir);
  const [setSideProjection, memberSidePerspective] = setRoleProjectionTypesForComposite(
    relationshipTypes,
    relationshipTypeId,
  );
  const sectionLabel = perspectiveDisplayLabel(relationshipTypes, setSideProjection, relationshipTypeId);
  const databaseTitle = titleFromProperties(database.properties);

  const plan = explodeTableWindowRequest(db, rowsQuery);
  if (plan.backend === "sql") {
    return await buildComposedDatabaseViewSql(
      db,
      composition,
      requestedTabId,
      dir,
      rowsQuery,
      databaseId,
      databaseTitle,
      relationshipTypeId,
      memberSidePerspective,
      sectionLabel,
    );
  }

  return await buildComposedDatabaseViewLegacy(
    db,
    composition,
    requestedTabId,
    dir,
    rowsQuery,
    databaseId,
    databaseTitle,
    relationshipTypeId,
    memberSidePerspective,
    sectionLabel,
  );
}
