import type {
  GraphSnapshot,
  GraphLodSnapshot,
  EditorNodePageDetail,
  NodeBodyDocument,
  NodeSummary,
  DatabaseViewDetail,
  RelationTableSection,
  RelationshipTypeOption,
  RewriteDatabaseSequenceParams,
  TableRowsQuery,
} from "tome-graph-interfaces";
import type { UserSettings, UserSettingsPatch } from "./user-settings";
import type { PublicExtensionsManifest } from "tome-graph-interfaces";
import type { SchemaFile } from "tome-graph-interfaces";
import type { WorkspaceFile } from "tome-graph-interfaces";
import type {
  ExecuteImpContext,
  ImpCollectionResult,
  ImpGraph,
} from "tome-graph-interfaces";

export type WorkspacePublic = WorkspaceFile & { archiveNodeTitle?: string };

export interface TomeCorpusPublic {
  id: string;
  access: "readwrite" | "readonly";
  label: string;
  homeNodeId: string;
  archiveNodeId: string;
  workspace: WorkspacePublic;
}

export type {
  DormantStatus,
  ExtensionLoadFailure,
  ExtensionLoadStage,
} from "tome-service-interfaces";

/** `/api/health` payload (includes cache-sync readiness while startup sync runs). */
export type ApiHealth = {
  ok: true;
  ready: boolean;
  syncing: boolean;
  phase?: string;
  progress?: number;
  current?: number;
  total?: number;
  message?: string;
  /** Present while the server is dormant (extensions failed to load). */
  dormant?: import("tome-service-interfaces").DormantStatus;
};

export type {
  GraphRelationship,
  GraphNode,
  GraphSnapshot,
  GraphLodSnapshot,
  DatabaseViewDetail,
  RelationshipTypeOption,
} from "tome-graph-interfaces";
export type { TableRowsQuery } from "tome-graph-interfaces";

export interface GetNodeOptions {
  tab?: string;
  /** @deprecated Use tab */
  view?: string;
  /** @deprecated Use tab */
  scope?: string;
  rows?: TableRowsQuery;
}

export interface GraphExplorerLodOptions {
  anchorId?: string;
  layerCount?: number;
}

export interface CreateNodeResponse {
  id: string;
  title: string;
}

export interface TomeHttpClient {
  getHealth(): Promise<ApiHealth>;
  getWorkspace(corpus?: string): Promise<WorkspacePublic>;
  listCorpora(): Promise<TomeCorpusPublic[]>;
  getHomeId(corpus?: string): Promise<string>;
  createNode(input: {
    title: string;
    body?: string;
    corpus?: string;
  }): Promise<CreateNodeResponse>;
  createRelationRow(
    sourceId: string,
    input: { type: string; title: string; properties?: Record<string, string> },
  ): Promise<CreateNodeResponse>;
  createDatabaseRow(
    databaseId: string,
    input: {
      title: string;
      view?: string;
      properties?: Record<string, string>;
      relations?: Array<{ type: string; targetId: string }>;
      orderScopeRelations?: Array<{ type: string; targetId: string }>;
    },
  ): Promise<CreateNodeResponse>;
  getNode(id: string, options?: GetNodeOptions | string): Promise<EditorNodePageDetail>;
  getDatabaseView(
    id: string,
    tabId?: string,
    rows?: TableRowsQuery,
  ): Promise<DatabaseViewDetail>;
  getRelationTable(
    nodeId: string,
    perspective: string,
    rows?: TableRowsQuery,
  ): Promise<RelationTableSection>;
  createRelationshipView(
    nodeId: string,
    relationshipTypeId: string,
    input: { name: string; sorts?: import("tome-graph-interfaces").ViewSortSpec[]; properties?: string[] },
  ): Promise<import("tome-graph-interfaces").ViewDefinition>;
  updateRelationshipView(
    nodeId: string,
    relationshipTypeId: string,
    viewId: string,
    input: {
      name?: string;
      sorts?: import("tome-graph-interfaces").ViewSortSpec[];
      properties?: string[];
    },
  ): Promise<import("tome-graph-interfaces").ViewDefinition>;
  deleteRelationshipView(
    nodeId: string,
    relationshipTypeId: string,
    viewId: string,
  ): Promise<void>;
  patchRelationshipViews(
    nodeId: string,
    relationshipTypeId: string,
    input: {
      viewOrder?: string[];
      properties?: string[];
    },
  ): Promise<{
    views?: import("tome-graph-interfaces").ViewDefinition[];
    properties?: string[];
  }>;
  deleteDatabaseColumn(
    databaseId: string,
    columnKey: string,
  ): Promise<{ rowsAffected: number; relationsUnlinked: number }>;
  createDatabaseColumn(
    databaseId: string,
    input: {
      key?: string;
      name: string;
      type: string;
      enumId?: string;
      association?: string;
      endpoint?: 0 | 1;
      viewId?: string;
    },
  ): Promise<{
    column: import("tome-graph-interfaces").TableColumnDef;
    rowsMigrated: number;
    relationsUnlinked: number;
    valuesCleared: number;
  }>;
  updateDatabaseColumn(
    databaseId: string,
    columnKey: string,
    input: {
      name?: string;
      newKey?: string;
      type?: string;
      enumId?: string | null;
      association?: string;
      endpoint?: 0 | 1;
    },
  ): Promise<{
    column: import("tome-graph-interfaces").TableColumnDef;
    rowsMigrated: number;
    relationsUnlinked: number;
    valuesCleared: number;
  }>;
  listTypeTables(): Promise<{ id: string; title: string }[]>;
  rewriteDatabaseSequence(
    databaseId: string,
    params: RewriteDatabaseSequenceParams,
  ): Promise<DatabaseViewDetail>;
  search(
    query: string,
    limit?: number,
    allowedTypeIds?: string[],
    options?: {
      role?: "title" | "content";
      activeCorpus?: string;
      participatesInProjectionType?: string;
      onlyActivePickingRole?: "source" | "target";
    },
  ): Promise<{ results: NodeSummary[]; searchAvailable: boolean }>;
  listRecent(limit?: number): Promise<NodeSummary[]>;
  saveNode(
    id: string,
    patch: { document?: NodeBodyDocument; title?: string },
    options?: { keepalive?: boolean },
  ): Promise<void>;
  saveDocument(id: string, document: NodeBodyDocument): Promise<void>;
  saveTitle(id: string, title: string): Promise<void>;
  updateDatabaseRowProperty(
    databaseId: string,
    nodeId: string,
    propertyKey: string,
    value: string | null,
  ): Promise<void>;
  updateStructuredProperty(
    nodeId: string,
    databaseId: string,
    propertyKey: string,
    value: unknown,
  ): Promise<void>;
  updateOutgoingRelationshipProperty(
    nodeId: string,
    type: string,
    targetId: string,
    propertyKey: string,
    value: string | null,
  ): Promise<void>;
  linkOutgoingRelationship(
    sourceId: string,
    input: { type: string; targetId: string },
  ): Promise<void>;
  unlinkOutgoingRelationship(
    sourceId: string,
    type: string,
    targetId: string,
  ): Promise<void>;
  removeDatabaseMember(databaseId: string, memberId: string): Promise<void>;
  moveRelationshipConnection(input: {
    type: string;
    oldSourceId: string;
    oldTargetId: string;
    newSourceId: string;
    newTargetId: string;
  }): Promise<void>;
  deleteNode(id: string): Promise<void>;
  archiveNode(id: string): Promise<void>;
  unarchiveNode(id: string): Promise<void>;
  addQuickLink(id: string, options?: { label?: string }): Promise<void>;
  removeQuickLink(id: string): Promise<void>;
  reorderQuickLinks(nodeIds: readonly string[]): Promise<void>;
  getGraphFull(): Promise<GraphSnapshot>;
  getGraphExplorerLod(options?: GraphExplorerLodOptions): Promise<GraphLodSnapshot>;
  queryNodes(graph: ImpGraph, context?: ExecuteImpContext): Promise<ImpCollectionResult>;
  getSchema(): Promise<SchemaFile>;
  listRelationshipTypes(): Promise<RelationshipTypeOption[]>;
  getRelationshipLinkOptions(
    sourceId: string,
    type: string,
  ): Promise<{ allowedTargetTypeIds: string[] | null }>;
  getUserSettings(): Promise<UserSettings>;
  patchUserSettings(patch: UserSettingsPatch): Promise<UserSettings>;
  getExtensionsManifest(): Promise<PublicExtensionsManifest>;
  prepareEditorBody(nodeId: string, markdown: string): Promise<string>;
  invokeExtension(componentId: string, input?: unknown, nodeId?: string): Promise<unknown>;
}

/** @deprecated Use TomeHttpClient */
export type EditorApiClient = TomeHttpClient;
