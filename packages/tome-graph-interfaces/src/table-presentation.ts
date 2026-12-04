import type { DatabaseRow } from "./database-view";

/** Synthetic group id for members with no group association. */
export const UNASSIGNED_GROUP_ID = "__unassigned__";

/** Synthetic scope tab id for members with no scope (`scope.viaGroups`). */
export const UNASSIGNED_SCOPE_ID = "__unassigned__";

/**
 * Scope tabs. Sources:
 * - `memberToScopeComposite`: each member links to its scope directly;
 * - `viaGroups`: a member's scope is its group's scope (`groups.groupToScopeComposite`),
 *   and members with no scope appear under an Unassigned tab;
 * - both: a member is in its group's scope and in any scope it links to directly
 *   (e.g. Scene → Part → Product, plus Scene → Product for scenes in no part).
 */
export interface RelationScopeLayerConfig {
  memberToScopeComposite?: string;
  viaGroups?: boolean;
  /**
   * Node property on scope nodes that orders the tabs (numeric ascending, then title).
   * Unset: ordered set-trait membership `order` of the scope node, then title.
   */
  sortProperty?: string;
  /** Tab title for members with no scope (`viaGroups` only). Default "Unassigned". */
  unassignedTitle?: string;
  excludeColumnKeys?: string[];
}

export interface RelationGroupsLayerConfig {
  memberToGroupComposite: string;
  groupTypeDatabaseId: string;
  /** When set with an active scope, only groups linked to that scope appear. */
  groupToScopeComposite?: string;
  unassignedGroupTitle: string;
  /** Match group by title when import created duplicate group nodes. */
  canonicalGroupByTitle?: boolean;
  excludeColumnKeys?: string[];
}

/**
 * Pins an Items table to an intrinsic edge sequence and enables row drag-and-drop
 * when the UI supports it (edits edge `order`, not view sorts).
 */
export interface SequenceLayerConfig {
  /**
   * Relationship type whose member-side edge carries `order` (for example member → group,
   * so order is per group). Unset: the `ordered`-trait set edge into the type table.
   */
  memberToSequenceComposite?: string;
  excludeColumnKeys?: string[];
}

/**
 * Presentation layers stored on a generated `views.json` record.
 * At least one of `scope`, `groups`, or `sequence` must be present.
 */
export interface TablePresentationLayers {
  scope?: RelationScopeLayerConfig;
  groups?: RelationGroupsLayerConfig;
  sequence?: SequenceLayerConfig;
  /** Extra column keys hidden for this composition (e.g. deprecated status). */
  excludeColumnKeys?: string[];
}

/**
 * Runtime composition: layers plus identity synthesized from the generated view
 * (`id` / `typeDatabaseId` = type-table `nodeId`).
 */
export interface TablePresentationComposition extends TablePresentationLayers {
  id: string;
  typeDatabaseId: string;
}

export interface RelationScopeTab {
  id: string;
  name: string;
}

export interface DatabaseRowGroup {
  groupId: string;
  title: string;
  rows: DatabaseRow[];
}

/** Presentation metadata the editor needs for add-row and cross-group drag. */
export interface DatabaseViewPresentation {
  compositionId: string;
  /** Active scope node id when a relation-scope layer is present. */
  scopeId?: string;
  /** Member→scope projection type for create/link. */
  scopeRelationType?: string;
  /**
   * The scope normally comes through the row's group (`scope.viaGroups`): `scopeRelationType`
   * links only rows created outside any group.
   */
  scopeViaGroups?: boolean;
  /** Member→group projection type for create/link. */
  groupRelationType?: string;
  /** Group composite association id (for unlink-by-composite). */
  groupCompositeType?: string;
  /** When true, rows follow intrinsic edge sequence and may be drag-edited. */
  sequenced?: boolean;
}

export interface RewriteDatabaseSequenceParams {
  orderedRowIds: string[];
  /** Active scope/custom tab id so the returned view matches the editor. */
  tabId?: string;
  /** When set, also move this row's group relation after rewriting sequence. */
  groupChange?: {
    rowId: string;
    targetGroupId: string;
  };
}
