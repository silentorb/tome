import type { RelationshipReadStore } from "../graph-store/relationship-read";
import { listRelationshipsFromSource, readStoreGetNode } from "../graph-store/relationship-read";
import { SET_TRAIT, typesWithTrait } from "tome-ontology";
import {
  isOrderedTraitComposite,
  loadRelationshipRuntimeFromContent,
  loadRelationshipTypesFromContent,
  memberSideProjectionType,
  orderedPropertyName,
  resolveContentPath,
} from "tome-flatfile";
import {
  firstRelatedNodeId,
  loadSemanticRelatedPathContext,
  type SemanticRelatedPathContext,
} from "../semantic-related-ids";
import { listSetMemberRowConnections } from "../set-membership";
import type { RelationScopeTab, TablePresentationComposition } from "tome-graph-interfaces";
import { UNASSIGNED_SCOPE_ID } from "tome-graph-interfaces";
import { numericSortKey, nodeTitle } from "./helpers";
import { unassignedScopeTitle } from "./member-page-layers";

async function scopeMembershipSortKey(
  db: RelationshipReadStore,
  scopeNodeId: string,
  contentDir: string,
): Promise<number> {
  const runtime = loadRelationshipRuntimeFromContent(contentDir);
  const registry = loadRelationshipTypesFromContent(contentDir);
  for (const composite of typesWithTrait(runtime, SET_TRAIT)) {
    if (!isOrderedTraitComposite(registry, composite)) continue;
    const def = registry.relationshipTypes[composite];
    if (!def) continue;
    const memberProjection = memberSideProjectionType(registry, composite);
    const property = orderedPropertyName(def);
    for (const edge of await listRelationshipsFromSource(db, scopeNodeId, memberProjection)) {
      return numericSortKey(edge.properties[property], 999);
    }
  }
  return 999;
}

async function scopeSortKey(
  db: RelationshipReadStore,
  scopeNodeId: string,
  sortProperty: string | undefined,
  contentDir: string,
): Promise<number> {
  if (sortProperty) {
    const node = await readStoreGetNode(db, scopeNodeId);
    return numericSortKey(node?.properties[sortProperty], 999);
  }
  return await scopeMembershipSortKey(db, scopeNodeId, contentDir);
}

/**
 * The scope nodes a member belongs to: (`scope.viaGroups`) its group's scope link, plus
 * (`scope.memberToScopeComposite`) its direct scope link. Empty when it has none.
 */
export async function memberScopeIds(
  db: RelationshipReadStore,
  memberId: string,
  composition: TablePresentationComposition,
  memberStartType: string,
  pathContext: SemanticRelatedPathContext,
): Promise<string[]> {
  const scope = composition.scope;
  if (!scope) return [];
  const ids = new Set<string>();
  const groups = composition.groups;
  if (scope.viaGroups && groups?.groupToScopeComposite) {
    const groupId = await firstRelatedNodeId(
      db,
      memberId,
      groups.memberToGroupComposite,
      memberStartType,
      pathContext,
    );
    const viaGroup = groupId
      ? await firstRelatedNodeId(
          db,
          groupId,
          groups.groupToScopeComposite,
          groups.groupTypeDatabaseId,
          pathContext,
        )
      : null;
    if (viaGroup) ids.add(viaGroup);
  }
  if (scope.memberToScopeComposite) {
    const direct = await firstRelatedNodeId(
      db,
      memberId,
      scope.memberToScopeComposite,
      memberStartType,
      pathContext,
    );
    if (direct) ids.add(direct);
  }
  return [...ids];
}

/** Discover distinct related scope nodes among type-table members. */
export async function discoverRelationScopes(
  db: RelationshipReadStore,
  typeDatabaseId: string,
  composition: TablePresentationComposition,
  contentDir?: string,
  pathContext?: SemanticRelatedPathContext,
): Promise<RelationScopeTab[]> {
  const dir = contentDir ?? resolveContentPath();
  const ctx = pathContext ?? loadSemanticRelatedPathContext(dir);
  const scopeIds = new Set<string>();
  let hasUnassigned = false;

  for (const connection of await listSetMemberRowConnections(db, typeDatabaseId, dir)) {
    const ids = await memberScopeIds(
      db,
      connection.sourceNodeId,
      composition,
      typeDatabaseId,
      ctx,
    );
    for (const id of ids) scopeIds.add(id);
    if (ids.length === 0) hasUnassigned = true;
  }

  const sortProperty = composition.scope?.sortProperty;
  const scopesWithKeys = await Promise.all(
    [...scopeIds].map(async (id) => ({
      id,
      name: await nodeTitle(db, id),
      sortKey: await scopeSortKey(db, id, sortProperty, dir),
    })),
  );
  scopesWithKeys.sort((a, b) => {
    if (a.sortKey !== b.sortKey) return a.sortKey - b.sortKey;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
  const scopes: RelationScopeTab[] = scopesWithKeys.map(({ id, name }) => ({ id, name }));
  if (composition.scope?.viaGroups && hasUnassigned) {
    scopes.push({ id: UNASSIGNED_SCOPE_ID, name: unassignedScopeTitle(composition) });
  }

  return scopes;
}

/** Whether a member belongs to the given scope tab (`UNASSIGNED_SCOPE_ID`: no scope). */
export async function memberMatchesScope(
  db: RelationshipReadStore,
  memberId: string,
  composition: TablePresentationComposition,
  scopeId: string,
  startType: string,
  pathContext: SemanticRelatedPathContext,
): Promise<boolean> {
  const memberScopes = await memberScopeIds(db, memberId, composition, startType, pathContext);
  if (scopeId === UNASSIGNED_SCOPE_ID && composition.scope?.viaGroups) {
    return memberScopes.length === 0;
  }
  return memberScopes.includes(scopeId);
}
