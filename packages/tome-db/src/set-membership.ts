import type { Relationship } from "tome-graph-interfaces";
import { SET_TRAIT, typesWithTrait } from "tome-ontology";
import {
  resolveContentPath,
  loadRelationshipRuntimeFromContent,
  loadRelationshipTypesFromContent,
  archiveNodeId,
  hasTableSchemaEntry,
  collectSetNodeIds,
  setSideProjectionType,
  memberSideProjectionType,
  setRoleRelationshipTypeForNode,
} from "tome-flatfile";
import {
  isGraphStoreBase,
  listRelationshipsFromSource,
  listRelationshipsToTarget,
  type RelationshipReadStore,
} from "./graph-store/relationship-read";

export { collectSetNodeIds } from "tome-flatfile";

export type SetKind = "type_table" | "archive";

function contentDirForReadStore(store: RelationshipReadStore, contentDir?: string): string {
  if (contentDir) return contentDir;
  if (isGraphStoreBase(store)) return store.contentDir;
  return resolveContentPath();
}

export async function memberSetIds(
  store: RelationshipReadStore,
  memberId: string,
  contentDir?: string,
): Promise<string[]> {
  const dir = contentDirForReadStore(store, contentDir);
  const runtime = loadRelationshipRuntimeFromContent(dir);
  const registry = loadRelationshipTypesFromContent(dir);
  const ids = new Set<string>();
  for (const composite of typesWithTrait(runtime, SET_TRAIT)) {
    const memberProjection = memberSideProjectionType(registry, composite);
    for (const rel of await listRelationshipsFromSource(store, memberId, memberProjection)) {
      ids.add(rel.targetNodeId);
    }
  }
  return [...ids];
}

export async function setMemberIds(
  store: RelationshipReadStore,
  setId: string,
  contentDir?: string,
): Promise<string[]> {
  const dir = contentDirForReadStore(store, contentDir);
  const runtime = loadRelationshipRuntimeFromContent(dir);
  const registry = loadRelationshipTypesFromContent(dir);
  const ids = new Set<string>();
  for (const composite of typesWithTrait(runtime, SET_TRAIT)) {
    const setProjection = setSideProjectionType(registry, composite);
    const memberProjection = memberSideProjectionType(registry, composite);
    for (const rel of await listRelationshipsFromSource(store, setId, setProjection)) {
      ids.add(rel.targetNodeId);
    }
    for (const rel of await listRelationshipsToTarget(store, setId, memberProjection)) {
      ids.add(rel.sourceNodeId);
    }
  }
  return [...ids];
}

export async function setKindForNode(
  store: RelationshipReadStore,
  nodeId: string,
  contentDir?: string,
): Promise<SetKind | null> {
  const dir = contentDirForReadStore(store, contentDir);
  const archiveId = archiveNodeId(dir);
  if (archiveId && nodeId === archiveId) return "archive";
  if (hasTableSchemaEntry(dir, nodeId)) return "type_table";
  if (
    (await setMemberIds(store, nodeId, dir)).length > 0 ||
    (await memberSetIds(store, nodeId, dir)).length > 0
  ) {
    return "type_table";
  }
  return null;
}

export async function isSetNode(
  store: RelationshipReadStore,
  nodeId: string,
  contentDir?: string,
): Promise<boolean> {
  return (await setKindForNode(store, nodeId, contentDir)) !== null;
}

export async function findSetEdge(
  store: RelationshipReadStore,
  memberId: string,
  setId: string,
  contentDir?: string,
): Promise<Relationship | null> {
  const dir = contentDirForReadStore(store, contentDir);
  const runtime = loadRelationshipRuntimeFromContent(dir);
  const registry = loadRelationshipTypesFromContent(dir);
  for (const composite of typesWithTrait(runtime, SET_TRAIT)) {
    const memberProjection = memberSideProjectionType(registry, composite);
    const memberSide = (await listRelationshipsFromSource(store, memberId, memberProjection)).find(
      (r) => r.targetNodeId === setId,
    );
    if (memberSide) return memberSide;

    const setProjection = setSideProjectionType(registry, composite);
    const setSide = (await listRelationshipsFromSource(store, setId, setProjection)).find(
      (r) => r.targetNodeId === memberId,
    );
    if (setSide) {
      return {
        ...setSide,
        sourceNodeId: memberId,
        targetNodeId: setId,
      };
    }
  }
  return null;
}

/** Set edges normalized for type-table row building (member as sourceNodeId). */
export async function listSetMemberRowConnections(
  store: RelationshipReadStore,
  setId: string,
  contentDir?: string,
): Promise<Relationship[]> {
  const dir = contentDirForReadStore(store, contentDir);
  const runtime = loadRelationshipRuntimeFromContent(dir);
  const registry = loadRelationshipTypesFromContent(dir);
  const byMember = new Map<string, Relationship>();
  for (const composite of setCompositesPreferringNode(runtime, setId, dir)) {
    const setProjection = setSideProjectionType(registry, composite);
    const memberProjection = memberSideProjectionType(registry, composite);
    for (const r of await listRelationshipsFromSource(store, setId, setProjection)) {
      if (byMember.has(r.targetNodeId)) continue;
      byMember.set(r.targetNodeId, {
        ...r,
        sourceNodeId: r.targetNodeId,
        targetNodeId: setId,
      });
    }
    for (const r of await listRelationshipsToTarget(store, setId, memberProjection)) {
      if (!byMember.has(r.sourceNodeId)) byMember.set(r.sourceNodeId, r);
    }
  }
  return [...byMember.values()];
}

/**
 * Set-trait types with the set's resolved type first (views / declared-type fallback), so
 * that type's edge (e.g. an ordered edge carrying `order` + scalars) wins when a member is
 * joined by several set-trait relationships.
 */
function setCompositesPreferringNode(
  runtime: ReturnType<typeof loadRelationshipRuntimeFromContent>,
  setId: string,
  dir: string,
): string[] {
  const all = typesWithTrait(runtime, SET_TRAIT);
  let preferred: string | null = null;
  try {
    preferred = setRoleRelationshipTypeForNode(setId, dir);
  } catch {
    preferred = null;
  }
  if (!preferred || !all.includes(preferred)) return all;
  return [preferred, ...all.filter((id) => id !== preferred)];
}

/**
 * Set-trait projection pairs used by {@link listSetMemberRowConnections} / SQL windows.
 * With `setId`, that set's resolved relationship type comes first (it wins per member).
 */
export function listSetMemberProjectionPairs(
  contentDir?: string,
  setId?: string,
): { setProjection: string; memberProjection: string }[] {
  const dir = contentDir ?? resolveContentPath();
  const runtime = loadRelationshipRuntimeFromContent(dir);
  const registry = loadRelationshipTypesFromContent(dir);
  const composites = setId
    ? setCompositesPreferringNode(runtime, setId, dir)
    : typesWithTrait(runtime, SET_TRAIT);
  return composites.map((composite) => ({
    setProjection: setSideProjectionType(registry, composite),
    memberProjection: memberSideProjectionType(registry, composite),
  }));
}
