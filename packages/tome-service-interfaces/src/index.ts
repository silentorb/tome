import type { TomeGraphServices } from "tome-graph-interfaces";
import type {
  Node,
  Properties,
  Relationship,
  TableSchemasFile,
  ViewsFile,
  WorkspaceFile,
} from "tome-graph-interfaces";

export type { TableSchemasFile, ViewsFile, WorkspaceFile } from "tome-graph-interfaces";

/** Per-entry options from `tome-server.json` (module-specific). */
export type TomeServiceModuleOptions = unknown;

/**
 * Public cache-sync readiness for HTTP health / gated routes during startup.
 * Populated from tome-db `CacheSync` progress events.
 */
export type CacheSyncPublicStatus = {
  ready: boolean;
  syncing: boolean;
  phase?: string;
  /** 0..1 when current+total are known. */
  progress?: number;
  current?: number;
  total?: number;
  message?: string;
};

/** What failed while loading an extension. */
export type ExtensionLoadStage =
  | "configuration"
  | "import"
  | "editor_bundle"
  | "searcher"
  | "authentication";

export type ExtensionLoadFailure = {
  extensionId: string;
  stage: ExtensionLoadStage;
  message: string;
};

/**
 * Dormant mode: something the server needs in order to operate failed to load, so it
 * runs just enough to report why (health + 503 on gated routes) until a reload succeeds
 * after an external fix.
 */
export type DormantStatus = {
  reason: "extensions";
  message: string;
  failures: ExtensionLoadFailure[];
};

/** LCD session store port for HTTP identity (implemented by tome-http). */
export type TomeSessionStorePort = {
  create(input: {
    accountNodeId: string;
  }):
    | { id: string; accountNodeId: string }
    | Promise<{ id: string; accountNodeId: string }>;
  get(
    id: string,
  ):
    | { id: string; accountNodeId: string }
    | null
    | Promise<{ id: string; accountNodeId: string } | null>;
  delete(id: string): void | Promise<void>;
};

/** Opened authentication provider (OIDC, etc.) — beginLogin / handleCallback. */
export type TomeAuthenticationProviderPort = {
  beginLogin(req: Request): Response | Promise<Response>;
  handleCallback(req: Request): Response | Promise<Response>;
};

/** Denial decision from Imp-query / modification authorizers. */
export type TomeAuthorizationDecision = "allow" | "deny";

/** Denial authorizer port (Imp query + modification; not HTTP verbs). */
export type TomeAuthorizerPort = {
  authorizeImpQuery(
    principal: { accountNodeId: string } | null,
    context: { graph: unknown; context?: unknown },
  ): TomeAuthorizationDecision | Promise<TomeAuthorizationDecision>;
  authorizeModification(
    principal: { accountNodeId: string } | null,
    context: { modification: string; payload?: unknown },
  ): TomeAuthorizationDecision | Promise<TomeAuthorizationDecision>;
};

/**
 * Built-in authorizer ids for `tome-server.json` `authorization` block.
 * Default when omitted: deny-everything (fail closed). allow-everything is
 * explicit opt-in only (light solo / trusted host). authorization-model reads
 * ontology.json types.authorizationModel.
 */
export type TomeBuiltInAuthorizerId =
  | "deny-everything"
  | "allow-everything"
  | "authorization-model";

/** Heterogeneous authorization selection (implementationId + future host-only options). */
export type TomeAuthorizationConfig = {
  implementationId: TomeBuiltInAuthorizerId;
};

/**
 * Host context passed into a service module when the server starts it.
 * `services` is the domain facade (`TomeGraphServices`), not a service module.
 */
export interface TomeServiceHost {
  services: TomeGraphServices;
  options: TomeServiceModuleOptions;
  /** Present while startup cache sync may still be running. */
  getCacheSyncStatus?: () => CacheSyncPublicStatus;
  /** Non-null while the server is dormant (see DormantStatus). */
  getDormantStatus?: () => DormantStatus | null;
  /** Shared session store for HTTP identity + authentication providers. */
  sessionStore?: TomeSessionStorePort;
  /** Opened authentication provider when an authentication-provider extension is loaded. */
  getAuthenticationProvider?: () => TomeAuthenticationProviderPort | null | undefined;
  /** Denial authorizer (server defaults to deny-everything). */
  getAuthorizer?: () => TomeAuthorizerPort;
  /**
   * When a user corpus is configured, validate Account node ids on session create.
   * Return false → HTTP 400 `unknown_account`.
   */
  validateAccountNodeId?: (accountNodeId: string) => boolean | Promise<boolean>;
}

/**
 * A service module the host starts (HTTP today; others later).
 * Must not encode URL paths or HTTP verbs in this package.
 */
export interface TomeServiceModule {
  readonly id: string;
  start(host: TomeServiceHost): void | Promise<void>;
  stop?(): void | Promise<void>;
}

/** Factory shape expected by `tome-server.json` `export` field for services. */
export type TomeServiceModuleFactory = () => TomeServiceModule;

/** Shared `{ id, module, export, options? }` entry for singular or array slots. */
export interface TomeServerModuleConfigEntry {
  id: string;
  module: string;
  export: string;
  options?: TomeServiceModuleOptions;
}

export interface TomeServerConfig {
  version: number;
  /**
   * Heterogeneous data stores keyed by id (flatfile corpora, sqlite cache, …).
   * Preferred over singular `store` / `cache`.
   */
  dataStores?: Record<string, TomeServerModuleConfigEntry>;
  /**
   * Sync wiring: Imp graph + optional query store id and node libraries.
   * When omitted with dataStores, host synthesizes flatfile→sqlite observe edges.
   */
  sync?: {
    graph?: unknown;
    queryStoreId?: string;
    libraries?: TomeServerModuleConfigEntry[];
  };
  /**
   * Denial authorizer selection. Omitted → deny-everything.
   * allow-everything must be set explicitly (never implied).
   */
  authorization?: TomeAuthorizationConfig;
  /**
   * Optional user/identity flatfile corpora (Account, Permission, grants).
   * Merged into `dataStores` at normalize time and synced into the **same**
   * ephemeral session SQLite as design corpora. Also set via `TOME_USER_CONTENT_PATH`
   * (single root, corpus id `identity`).
   */
  userCorpora?: TomeCorpusConfig[];
  /**
   * @deprecated Prefer `dataStores`. Still accepted; migrated at parse time.
   */
  store?: TomeServerModuleConfigEntry;
  /**
   * @deprecated Prefer `dataStores`. Still accepted; migrated at parse time.
   */
  cache?: TomeServerModuleConfigEntry;
  /** Zero or more protocol adapters (e.g. HTTP). */
  services: TomeServerModuleConfigEntry[];
}

/** Normalized host config after legacy migrate. */
export interface NormalizedTomeServerConfig {
  version: number;
  dataStores: Record<string, TomeServerModuleConfigEntry>;
  sync: {
    graph?: unknown;
    queryStoreId?: string;
    libraries?: TomeServerModuleConfigEntry[];
  };
  /** Resolved built-in authorizer selection (always present; default deny-everything). */
  authorization: TomeAuthorizationConfig;
  services: TomeServerModuleConfigEntry[];
  /**
   * Convenience: primary flatfile module entry when present.
   * Absent for Queryable SoT-only configs (no file SoT).
   */
  store?: TomeServerModuleConfigEntry;
  /** Convenience: query store module entry (`sync.queryStoreId`). */
  cache: TomeServerModuleConfigEntry;
}

// ---------------------------------------------------------------------------
// Store change events (store owns watching; domain subscribes)
// ---------------------------------------------------------------------------

export type StoreChangeKind =
  | "node"
  | "relationships"
  | "relationship-types"
  | "schema"
  | "dynamic-properties"
  | "views"
  | "workspace"
  | "sequencing"
  | "extensions"
  | "table-schemas"
  | "unknown";

export interface StoreChangeEvent {
  /** Relative or basename hint suitable for sync routing (e.g. node file name). */
  path: string;
  kind: StoreChangeKind;
}

export type StoreChangeListener = (event: StoreChangeEvent) => void;

// ---------------------------------------------------------------------------
// Store / cache file + row shapes used by the runtime contracts
// ---------------------------------------------------------------------------

export interface RelationshipEntry {
  a: string;
  b: string;
  type: string;
  properties?: Properties;
}

export interface RelationshipsFile {
  version: number;
  relationships: RelationshipEntry[];
}

export type PerspectiveLabelConfig =
  | string
  | { title: string; linkAdd?: string; linkExisting?: boolean };

export type PerspectivePair = [PerspectiveLabelConfig, PerspectiveLabelConfig];

export interface TraitObjectEntry {
  key: string;
  [configKey: string]: unknown;
}

export type TraitEntry = string | TraitObjectEntry;

export interface RelationshipTypeEndpointConstraint {
  /** When omitted, the endpoint is open (any node). */
  typeId?: string;
}

export interface RelationshipTypeEndpoints {
  0: RelationshipTypeEndpointConstraint;
  1: RelationshipTypeEndpointConstraint;
}

export interface RelationshipTypeDefinition {
  perspectives: PerspectivePair;
  linkExisting?: boolean;
  traits?: TraitEntry[];
  endpoints?: RelationshipTypeEndpoints;
}

export interface RelationshipTypesFile {
  version: number;
  relationshipTypes: Record<string, RelationshipTypeDefinition>;
}

export interface DynamicPropertyFileEntry {
  id: string;
  owner: string;
  columnKey: string;
  columnName: string;
  columnType: string;
  resolverId: string;
  params?: Record<string, unknown>;
}

export interface DynamicColumnSetFileEntry {
  id: string;
  owner: string;
  columnKeyPattern: string;
  columnNamePattern: string;
  columnType: string;
  resolverId: string;
  params?: Record<string, unknown>;
}

export interface DynamicPropertiesFile {
  version: number;
  properties: DynamicPropertyFileEntry[];
  columnSets: DynamicColumnSetFileEntry[];
}

export interface RelationshipRecordRow {
  id: string;
  nodeA: string;
  nodeB: string;
  compositeType: string;
  properties: Properties;
}

export interface RelationshipProjectionRow {
  id: string;
  recordId: string;
  sourceNodeId: string;
  targetNodeId: string;
  type: string;
  properties: Properties;
}

export interface GraphCounts {
  nodes: number;
  relationships: number;
}

/** Encode/decode relationship property bags for cache storage (e.g. enum indices). */
export interface RelationshipPropertyCodec {
  encode(properties: Properties): Properties;
  decode(properties: Properties): Properties;
}

export interface TomeQueryCacheOpenOptions {
  /** SQLite file path. */
  dbPath?: string;
  clean?: boolean;
  propertyCodec?: RelationshipPropertyCodec;
  /** Local perspective types for set-trait filtering (archive, type filters). */
  memberPerspectives?: () => readonly string[];
}

export type CorpusAccess = "readwrite" | "readonly";

export interface TomeCorpusConfig {
  /** Stable slug (e.g. `marloth`, `translucence`). */
  id: string;
  /** Content root (`content/`). */
  contentPath: string;
  /** Defaults to `readwrite`. */
  access?: CorpusAccess;
}

export interface TomeCorpusInfo {
  id: string;
  contentDir: string;
  access: CorpusAccess;
  workspace: WorkspaceFile;
}

/** Ephemeral SQLite corpora catalog row (no contentDir — host paths stay on the open store). */
export interface CachedCorpusInfo {
  id: string;
  access: CorpusAccess;
  workspace: WorkspaceFile;
}

export interface TomeDataStoreOpenOptions {
  /** Content root (`content/`) for a solo corpus. */
  contentPath?: string;
  /**
   * Two or more corpora for a composite session.
   * When set, `contentPath` is ignored (primary is `corpora[0]`).
   */
  corpora?: TomeCorpusConfig[];
}

/**
 * Canonical data store (flatfile today). Owns change notifications.
 * Solo stores expose a single corpus; composites front many.
 */
export interface TomeDataStore {
  /** Primary corpus content root (`content/`). */
  readonly contentDir: string;

  /** Resolve which corpus owns a node id, or null if unknown. */
  locateNode(id: string): string | null;
  /** Configured corpora (one entry for solo). */
  listCorpora(): readonly TomeCorpusInfo[];

  listNodeIds(): string[];
  readNode(id: string): Node | null;
  writeNode(node: Node, body?: string): void;
  deleteNodeFile(id: string): void;
  mergeNodeProperties(id: string, patch: Properties): boolean;

  readRelationshipsFile(): RelationshipsFile;
  writeRelationshipsFile(file: RelationshipsFile): void;
  readRelationshipTypesFile(): RelationshipTypesFile;
  writeRelationshipTypesFile(file: RelationshipTypesFile): void;

  findContentEntry(source: string, target: string, localType: string): RelationshipEntry | null;
  findRelationship(
    source: string,
    target: string,
    localType: string,
  ): {
    id: string;
    sourceNodeId: string;
    targetNodeId: string;
    type: string;
    properties: Properties;
  } | null;
  upsertRelationship(
    source: string,
    target: string,
    localType: string,
    properties?: Properties,
  ): void;
  mergeRelationshipProperties(
    source: string,
    target: string,
    localType: string,
    patch: Properties,
  ): void;
  replaceRelationshipProperties(
    source: string,
    target: string,
    localType: string,
    properties: Properties,
  ): boolean;
  deleteRelationship(source: string, target: string, localType: string): boolean;
  removeIncidentRelationships(nodeId: string): void;

  readDynamicPropertiesFile(): DynamicPropertiesFile;
  writeDynamicPropertiesFile(file: DynamicPropertiesFile): void;
  readViewsFile(): ViewsFile;
  writeViewsFile(file: ViewsFile): void;
  readTableSchemasFile(): TableSchemasFile;
  writeTableSchemasFile(file: TableSchemasFile): void;
  readWorkspaceFile(): WorkspaceFile;
  writeWorkspaceFile(file: WorkspaceFile): void;

  /** Subscribe to store change events. Returns unsubscribe. */
  subscribe(listener: StoreChangeListener): () => void;
  startWatching(): void;
  stopWatching(): void;
  close(): void;
}

/**
 * Query cache (SQLite today). No content-path coupling.
 */

/** Sort key for {@link TomeQueryCache.listRelationshipsFromSourceWindow}. */
export interface RelationshipProjectionWindowSort {
  column: string;
  direction: "asc" | "desc";
}

/** Window + sort for outgoing projection listing (SQL ORDER BY / LIMIT / OFFSET). */
export interface RelationshipProjectionWindowQuery {
  sorts?: RelationshipProjectionWindowSort[];
  /** Omit or null → return the full ordered set (static export). */
  limit?: number | null;
  offset?: number;
}

export interface RelationshipProjectionWindowResult {
  relationships: Relationship[];
  total: number;
}

/** One set-trait composite's directed projections for membership listing. */
export interface SetMemberProjectionPair {
  setProjection: string;
  memberProjection: string;
}

/** Sort key for {@link TomeQueryCache.listMemberPage}. */
export interface MemberPageSort {
  column: string;
  direction: "asc" | "desc";
}

/**
 * Relation-count ORDER BY: count outgoing projections of these types from the member.
 * Include both symmetric endpoints when the association is symmetric.
 */
export interface MemberPageRelationCountSort {
  column: string;
  projectionTypes: string[];
}

/**
 * Expression-index ORDER BY: sort by precomputed `expression_index_values.sort_value`
 * for the given content-addressed digest (dyn aggregate / Imp sub-expression).
 */
export interface MemberPageExpressionIndexSort {
  column: string;
  digest: string;
}

/**
 * Relation-column display selected in the member-page SQL (bound display field).
 * `projectionTypes` includes symmetric partner types when applicable.
 * When `compositeType` is set, prefer outgoing composite edges when any exist;
 * otherwise fall back to typed outgoing projections.
 */
export interface MemberPageRelationFieldSelect {
  /** Table column key; used to map SQL payloads onto `relationCells`. */
  column: string;
  projectionTypes: string[];
  compositeType?: string;
}

/** One relation link as returned from member-page SQL JSON aggregates. */
export interface MemberPageRelationFieldLink {
  targetId: string;
  title: string;
}

/** Optional scope predicate on a member-page read (composition scope layer). */
export interface MemberPageScopeFilter {
  /** member → scope, or group → scope when `viaGroupProjectionType` is set. */
  projectionType: string;
  scopeNodeId: string;
  /** member → group hop before `projectionType` (scope through the member's group). */
  viaGroupProjectionType?: string;
  /** With `viaGroupProjectionType`: direct member → scope projection also counted. */
  directProjectionType?: string;
  /** With `viaGroupProjectionType`: keep members with no scope (by group or directly). */
  unassigned?: boolean;
}

/** Optional group enrichment on a member-page read (composition groups layer). */
export interface MemberPageGroupsQuery {
  /** Directed projection type from member → group. */
  memberToGroupProjectionType: string;
  /** Group type-table id (set node for group headers). */
  groupTypeDatabaseId: string;
  /** Set-trait pairs for the group type table (membership edges). */
  groupSetProjections: SetMemberProjectionPair[];
  /** When set with scopeNodeId, only groups linked to that scope. */
  groupToScopeProjectionType?: string;
  scopeNodeId?: string;
  /** Remap duplicate group nodes by title within the scoped header set (default true). */
  canonicalGroupByTitle?: boolean;
}

/**
 * Unified member-page read for plain Items and composed presentations.
 * Optional scope/groups/sorts/display/window fields are filled by the orchestrator.
 */
export interface MemberPageQuery {
  projections: SetMemberProjectionPair[];
  sorts?: MemberPageSort[];
  /** Relation column → projection types for COUNT ORDER BY. */
  relationCounts?: MemberPageRelationCountSort[];
  /** Fixed dyn / expression-index sorts (digest must be ready in the catalog). */
  expressionIndexSorts?: MemberPageExpressionIndexSort[];
  /**
   * Relation-column display fields to select in the page query (JSON link arrays).
   * Parallel payloads appear on {@link MemberPageResult.relationFieldsByRow}.
   */
  relationFields?: MemberPageRelationFieldSelect[];
  /** When true and sorts empty, ORDER BY intrinsic edge `order` then member title. */
  intrinsicSequence?: boolean;
  /**
   * Member-side projection type whose edge carries the intrinsic `order` (e.g. member → group).
   * Unset: the set-trait membership edge.
   */
  sequenceProjectionType?: string;
  /** Composition scope layer: keep members linked to this scope node. */
  scope?: MemberPageScopeFilter;
  /** Composition groups layer: resolve group id / group-major order. */
  groups?: MemberPageGroupsQuery;
  /**
   * When set, return only these member ids (table search hydrate).
   * Ignores limit/offset; caller reorders to search rank.
   */
  memberIds?: readonly string[];
  /** Omit or null → return the full ordered set (static export). */
  limit?: number | null;
  offset?: number;
}

export interface MemberPageResult {
  /** Membership edges normalized with member as `sourceNodeId` and set as `targetNodeId`. */
  relationships: Relationship[];
  total: number;
  /**
   * Parallel to `relationships`: resolved group id, or `null` for unassigned.
   * Present when the query requested `groups` (may be an empty array).
   */
  groupIds?: (string | null)[];
  /**
   * Parallel to `relationships`: per-row map of column key → relation links.
   * Present when the query requested `relationFields` (may be empty maps).
   */
  relationFieldsByRow?: Record<string, MemberPageRelationFieldLink[]>[];
}

/** Scope discovery among set members (composed table tabs). */
export interface DistinctSetMemberScopeQuery {
  projections: SetMemberProjectionPair[];
  /** Directed projection type from member → scope. */
  scopeProjectionType: string;
  /**
   * Member-side projection types used on scope nodes for ordered-set membership sort
   * (same role as JS `scopeMembershipSortKey`).
   */
  scopeOrderProjectionTypes?: string[];
  /** member → group hop; `scopeProjectionType` is then group → scope. */
  viaGroupProjectionType?: string;
  /** With `viaGroupProjectionType`: direct member → scope projection also counted. */
  directProjectionType?: string;
  /** Scope-node property ordering the tabs (numeric); takes precedence over scopeOrderProjectionTypes. */
  scopeSortProperty?: string;
}

export interface DistinctSetMemberScopeRow {
  id: string;
  title: string;
  sortKey: number;
}

/**
 * Group headers for a composed presentation (optional scope filter). In a scope, headers sort by
 * `order` on the group → scope edge first, then the group's set-membership order, then title.
 */
export interface ComposedGroupHeadersQuery {
  groupTypeDatabaseId: string;
  groupSetProjections: SetMemberProjectionPair[];
  groupToScopeProjectionType?: string;
  scopeNodeId?: string;
}

export interface ComposedGroupHeaderRow {
  id: string;
  title: string;
  sortKey: number;
}

export interface TomeQueryCache {
  readonly path: string;

  setMeta(key: string, value: string): Promise<void>;
  getMeta(key: string): Promise<string | null>;

  /**
   * Upsert node properties. When `corpusId` is provided (including `null`), updates
   * `nodes.corpus_id` for Imp corpus filters / ownership lookups.
   */
  upsertNode(id: string, properties?: Properties, corpusId?: string | null): Promise<void>;
  mergeNodeProperties(id: string, properties: Properties): Promise<void>;
  getNode(id: string): Promise<Node | null>;
  deleteNode(id: string): Promise<boolean>;
  isNodeArchived(id: string): Promise<boolean>;
  /** Owning corpus id for a node, or null when unknown / unset. */
  corpusIdForNode(nodeId: string): Promise<string | null>;
  /** All node ids in a corpus (including archived). */
  nodeIdsInCorpus(corpusId: string): Promise<string[]>;

  clearCorpora(): Promise<void>;
  upsertCorpus(info: CachedCorpusInfo): Promise<void>;
  listCorporaFromCache(): Promise<CachedCorpusInfo[]>;
  getCorpus(id: string): Promise<CachedCorpusInfo | null>;

  clearRelationshipCache(): Promise<void>;
  upsertRelationshipRecord(record: RelationshipRecordRow): Promise<void>;
  upsertRelationshipProjection(projection: RelationshipProjectionRow): Promise<void>;
  upsertRelationship(
    sourceNodeId: string,
    targetNodeId: string,
    type: string,
    properties?: Properties,
  ): Promise<void>;
  mergeRelationshipProperties(id: string, properties: Properties): Promise<void>;
  deleteRelationship(sourceNodeId: string, targetNodeId: string, type: string): Promise<boolean>;
  getRelationshipRecord(id: string): Promise<RelationshipRecordRow | null>;
  getRelationship(id: string): Promise<Relationship | null>;

  listArchiveMemberIds(archiveId: string, memberPerspectives?: readonly string[]): Promise<string[]>;
  recomputeArchivedFlags(
    archiveId: string | readonly string[],
    memberPerspectives?: readonly string[],
  ): Promise<void>;

  counts(): Promise<GraphCounts>;
  searchNodesByTitle(
    pattern: string,
    limit: number,
    allowedTypeIds?: readonly string[],
    allowedNodeIds?: ReadonlySet<string>,
  ): Promise<{ id: string; title: string }[]>;
  searchNodesByBody(
    pattern: string,
    limit: number,
    allowedTypeIds?: readonly string[],
    allowedNodeIds?: ReadonlySet<string>,
  ): Promise<{ id: string; title: string }[]>;
  /**
   * Title-then-body LIKE window for table `q` (SQL order; accurate total).
   * `limit: null` returns all matches after offset.
   */
  searchNodesLikeWindow(
    pattern: string,
    options: {
      offset?: number;
      limit?: number | null;
      allowedTypeIds?: readonly string[];
      allowedNodeIds?: ReadonlySet<string>;
    },
  ): Promise<{ rows: { id: string; title: string }[]; total: number }>;
  listNodesByTitle(
    limit: number,
    allowedTypeIds?: readonly string[],
    allowedNodeIds?: ReadonlySet<string>,
  ): Promise<{ id: string; title: string }[]>;
  listNodesByModifiedAt(
    limit: number,
    allowedTypeIds?: readonly string[],
  ): Promise<{ id: string; title: string }[]>;
  /** Distinct node ids that participate in projections of the given type. */
  listNodeIdsForProjectionType(projectionType: string): Promise<string[]>;
  /** Distinct source node ids for projections of the given type. */
  listSourceNodeIdsForProjectionType(projectionType: string): Promise<string[]>;
  listNodesWithBodyLike(pattern: string): Promise<{ id: string; body: string }[]>;
  listNodesForGraphExport(): Promise<{ id: string; title: string }[]>;
  listRelationshipsForGraphExport(): Promise<{
    id: string;
    sourceNodeId: string;
    targetNodeId: string;
    type: string;
  }[]>;
  listRelationshipsFromSource(sourceNodeId: string, type?: string): Promise<Relationship[]>;
  listRelationshipsToTarget(targetNodeId: string, type?: string): Promise<Relationship[]>;
  /**
   * Distinct projection `type` values for outgoing edges from `sourceNodeId`.
   * Used to discover relation sections without loading every projection row.
   */
  listOutgoingProjectionTypes(sourceNodeId: string): Promise<string[]>;
  /**
   * Distinct EAV property keys (plus promoted cell keys such as `priority` when set)
   * on outgoing projections of `type` from `sourceNodeId`.
   */
  listOutgoingProjectionPropertyKeys(sourceNodeId: string, type: string): Promise<string[]>;
  /**
   * Ordered window of outgoing projections for one type. Sort/limit/offset run in SQL.
   * `total` is the full matching count (before limit/offset).
   */
  listRelationshipsFromSourceWindow(
    sourceNodeId: string,
    type: string,
    query?: RelationshipProjectionWindowQuery,
  ): Promise<RelationshipProjectionWindowResult>;
  /**
   * Ordered window of set membership edges for a type-table member page.
   * Optional scope/groups/sorts/display run in SQL (Analyze→Bind→Plan→Emit).
   * `total` is the full matching count (before limit/offset).
   * Returned relationships are normalized (member as source, set as target).
   * When `memberIds` is set, returns only those members (search hydrate; ignores limit/offset).
   */
  listMemberPage(setId: string, query: MemberPageQuery): Promise<MemberPageResult>;
  /**
   * Distinct member node ids for a set (optional scope filter via `query.scope`).
   * No Relationship DTOs / display fields.
   */
  listMemberPageNodeIds(setId: string, query: MemberPageQuery): Promise<string[]>;
  /** Distinct related (target) node ids for an outgoing projection. */
  listRelatedTargetNodeIds(sourceNodeId: string, type: string): Promise<string[]>;
  /** Outgoing edges whose target is in `targetIds`; caller reorders to search rank. */
  listRelationshipsFromSourceForTargetIds(
    sourceNodeId: string,
    type: string,
    targetIds: readonly string[],
  ): Promise<Relationship[]>;
  /**
   * Distinct scope node ids among set members (composed scope tabs).
   * Ordered by optional scope membership `order`, then title.
   */
  listDistinctSetMemberScopeIds(
    setId: string,
    query: DistinctSetMemberScopeQuery,
  ): Promise<DistinctSetMemberScopeRow[]>;
  /**
   * Expression-index catalog: status for a content-addressed digest.
   * `ready` means values may be used in ORDER BY; `missing` / `stale` need rebuild.
   */
  getExpressionIndexStatus(digest: string): Promise<"ready" | "stale" | "building" | "missing">;
  /**
   * Replace all values for `digest` and mark the catalog row ready.
   * Callers hold single-flight coordination outside the DB.
   */
  replaceExpressionIndexValues(
    digest: string,
    expressionJson: string,
    values: readonly { memberId: string; sortValue: number }[],
  ): Promise<void>;
  /**
   * Upsert value rows for `digest` without deleting other members.
   * Clears `dirty_member_ids` and marks the catalog row ready.
   */
  upsertExpressionIndexValues(
    digest: string,
    expressionJson: string,
    values: readonly { memberId: string; sortValue: number }[],
  ): Promise<void>;
  /** Remove value rows for the given member ids (membership removals). */
  deleteExpressionIndexValues(digest: string, memberIds: readonly string[]): Promise<void>;
  /**
   * Dirty member ids recorded when this digest was marked stale, or `null`
   * when a full rebuild is required (unknown dirty set).
   */
  getExpressionIndexDirtyMemberIds(digest: string): Promise<string[] | null>;
  /** Mark one digest (or all when omitted) as stale so the next read rebuilds. */
  markExpressionIndexesStale(digest?: string): Promise<void>;
  /**
   * Mark ready digests whose `expression_json.reachTypes` intersect `types`
   * as stale. Digests without `reachTypes` (legacy) are treated as matching.
   * When `dirtyMemberIds` is omitted, clears dirty tracking (full rebuild).
   */
  markExpressionIndexesStaleForTypes(
    types: readonly string[],
    dirtyMemberIds?: readonly string[],
  ): Promise<void>;
  /** Group-type members for composed group headers (optional scope filter). */
  listComposedGroupHeaders(query: ComposedGroupHeadersQuery): Promise<ComposedGroupHeaderRow[]>;
  countIncidentRelationships(nodeId: string): Promise<number>;
  listDistinctRelationshipTypes(): Promise<string[]>;

  queryAll<T extends Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]>;
  runExec(sql: string, ...params: unknown[]): Promise<void>;
  /**
   * Run `fn` with exclusive access to the cache (no interleaved RPCs).
   * Required for BEGIN…COMMIT multi-step work against a worker-backed cache.
   */
  transaction<T>(fn: (cache: TomeQueryCache) => Promise<T>): Promise<T>;
  finalize(): Promise<void>;
  close(): Promise<void>;
}

export interface TomeStoreModule {
  readonly id: string;
  open(options?: TomeDataStoreOpenOptions): TomeDataStore;
}

export interface TomeCacheModule {
  readonly id: string;
  open(options?: TomeQueryCacheOpenOptions): Promise<TomeQueryCache>;
}

export type TomeStoreModuleFactory = () => TomeStoreModule;
export type TomeCacheModuleFactory = () => TomeCacheModule;

export {
  BYTES_PER_SAMPLE_EST,
  DEFAULT_BATCH_DELETE_MB,
  DEFAULT_MAX_MB,
  DEFAULT_SLOW_MS,
  ProfilingStore,
  PROFILING_DB_FILENAME,
  PROFILING_SPANS_TABLE,
  SQL_TRUNCATE,
  configureProfiling,
  deriveRowCaps,
  ensureProfilingStore,
  getProfilingConfig,
  getProfilingContext,
  getProfilingStore,
  isProfilingEnabled,
  mbToBytes,
  mbToRows,
  newProfilingSpanId,
  newProfilingTraceId,
  openProfilingStore,
  recordProfilingSpan,
  recordSqlProfilingSpan,
  resetProfilingForTests,
  resolveProfilingDbPath,
  resolveProfilingFromEnv,
  runInProfilingTrace,
  runInProfilingTraceAsync,
  setProfilingStore,
  truncateSql,
  instrumentSqliteDatabaseForProfiling,
  withProfilingSpan,
  withProfilingSpanAsync,
  type ProfilingAttributes,
  type ProfilingConfig,
  type ProfilingSpan,
  type ProfilingSpanKind,
} from "./profiling";

export type {
  SyncIdSet,
  SyncEntityOps,
  SyncPartialScope,
  SyncScope,
  SyncSourceRead,
  SyncSignal,
  DataStoreKind,
  DataStoreCapabilities,
  SyncEndpoint,
} from "./sync";
export {
  emptySyncEntityOps,
  emptySyncPartialScope,
  mergeSyncPartialScope,
  isSyncPartialScopeEmpty,
} from "./sync";
