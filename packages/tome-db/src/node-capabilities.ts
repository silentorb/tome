import type { Node, Properties } from "tome-graph-interfaces";
import {
  CORE_IS_A_KIND_TO_TYPE_PROJECTION,
  CORE_IS_A_TYPE_ID,
  CORE_IS_A_TYPE_TO_KIND_PROJECTION,
} from "tome-graph-interfaces";
import { resolveContentPath } from "tome-flatfile";
import { loadRelationshipTypesFromContent } from "tome-flatfile";
import { isDeclaredTypeNode } from "tome-flatfile";
import {
  memberSideProjectionType,
  memberSideProjectionTypes,
  setSideProjectionTypes,
  setTraitRelationshipTypeIds,
} from "tome-flatfile";
import {
  listRelationshipsFromSource,
  listRelationshipsToTarget,
  readStoreGetNode,
  type RelationshipReadStore,
} from "./graph-store/relationship-read";
import {
  predicateScopedTypeIdsForInstance,
  scopedTypeTableIds,
} from "./predicate-membership";

function titleFromProperties(properties: Record<string, unknown>): string {
  const title = properties.title;
  if (typeof title === "string" && title.trim()) return title.trim();
  const alias = properties.alias;
  if (typeof alias === "string" && alias.trim()) return alias.trim();
  return "Untitled";
}

/** True when some node is-a `nodeId` directly (it has kinds: instances or subtypes). */
export async function hasTypeInstances(
  store: RelationshipReadStore,
  nodeId: string,
): Promise<boolean> {
  if (
    (await listRelationshipsFromSource(store, nodeId, CORE_IS_A_TYPE_TO_KIND_PROJECTION)).length > 0
  ) {
    return true;
  }
  return (
    (await listRelationshipsToTarget(store, nodeId, CORE_IS_A_KIND_TO_TYPE_PROJECTION)).length > 0
  );
}

/** True when the node is the set side of any set-trait relationship (is-a, membership, …). */
export async function hasSetMembers(
  store: RelationshipReadStore,
  nodeId: string,
  contentDir?: string,
): Promise<boolean> {
  const dir = contentDir ?? resolveContentPath();
  const registry = loadRelationshipTypesFromContent(dir);
  for (const projection of memberSideProjectionTypes(registry)) {
    if ((await listRelationshipsToTarget(store, nodeId, projection)).length > 0) return true;
  }
  for (const projection of setSideProjectionTypes(registry)) {
    if ((await listRelationshipsFromSource(store, nodeId, projection)).length > 0) return true;
  }
  return false;
}

/**
 * Table node (Doc: gets a Members table, columns, add-row): a declared type node (a
 * `table-schemas.json` key or ontology role type table), or any set with members — is-a kinds
 * or plain membership. Broader than typing: being a set here does **not** make the node a
 * type of its members (see {@link typeIdsForInstance}).
 */
export async function isTypeTableNode(
  store: RelationshipReadStore,
  nodeId: string,
  contentDir?: string,
): Promise<boolean> {
  const dir = contentDir ?? resolveContentPath();
  if (isDeclaredTypeNode(nodeId, dir)) return true;
  return hasSetMembers(store, nodeId, dir);
}

async function isATargets(store: RelationshipReadStore, nodeId: string): Promise<string[]> {
  return (
    await listRelationshipsFromSource(store, nodeId, CORE_IS_A_KIND_TO_TYPE_PROJECTION)
  ).map((rel) => rel.targetNodeId);
}

/**
 * Legacy typing (compat `set-membership-typing`): membership into a declared type node
 * through a set-trait type other than is-a.
 */
async function legacySetTypeIds(
  store: RelationshipReadStore,
  nodeId: string,
  dir: string,
): Promise<string[]> {
  const registry = loadRelationshipTypesFromContent(dir);
  const ids = new Set<string>();
  for (const composite of setTraitRelationshipTypeIds(registry)) {
    if (composite === CORE_IS_A_TYPE_ID) continue;
    const projection = memberSideProjectionType(registry, composite);
    for (const rel of await listRelationshipsFromSource(store, nodeId, projection)) {
      if (isDeclaredTypeNode(rel.targetNodeId, dir)) ids.add(rel.targetNodeId);
    }
  }
  return [...ids];
}

/**
 * Nearest types of a node (a variation of the canonical {@link typeIdsForInstance}, used by
 * presentation): direct is-a targets, predicate-scoped hubs that select it, and legacy
 * set-membership typing. Edges to predicate-scoped hubs are scalar carriers only.
 */
export async function nearestTypeIdsForInstance(
  store: RelationshipReadStore,
  nodeId: string,
  contentDir?: string,
): Promise<string[]> {
  const dir = contentDir ?? resolveContentPath();
  const scopedHubs = scopedTypeTableIds(dir);
  const fromEdges = [
    ...(await isATargets(store, nodeId)),
    ...(await legacySetTypeIds(store, nodeId, dir)),
  ].filter((hubId) => !scopedHubs.has(hubId));
  const fromPredicates = await predicateScopedTypeIdsForInstance(store, nodeId, dir);
  return [...new Set([...fromEdges, ...fromPredicates])];
}

/**
 * A node's types (canonical; tome-spec core-ontology § Type identity): the transitive
 * closure over is-a, starting from {@link nearestTypeIdsForInstance}. Later steps follow
 * is-a only; cycles terminate.
 */
export async function typeIdsForInstance(
  store: RelationshipReadStore,
  nodeId: string,
  contentDir?: string,
): Promise<string[]> {
  const nearest = await nearestTypeIdsForInstance(store, nodeId, contentDir);
  const seen = new Set<string>(nearest);
  const queue = [...nearest];
  while (queue.length > 0) {
    const typeId = queue.shift()!;
    for (const superType of await isATargets(store, typeId)) {
      if (seen.has(superType)) continue;
      seen.add(superType);
      queue.push(superType);
    }
  }
  return [...seen];
}

/** Lexicographically first nearest-type title for an instance page, when any. */
export async function primaryTypeTitleForInstance(
  store: RelationshipReadStore,
  nodeId: string,
): Promise<string | null> {
  const titles: string[] = [];
  for (const typeId of await nearestTypeIdsForInstance(store, nodeId)) {
    const typeNode = await readStoreGetNode(store, typeId);
    if (!typeNode) continue;
    const title = titleFromProperties(typeNode.properties);
    if (title !== "Untitled") titles.push(title);
  }
  if (titles.length === 0) return null;
  titles.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  return titles[0]!;
}

export async function isTypeTableCandidate(
  node: Pick<Node, "properties"> & { id?: string },
  store?: RelationshipReadStore,
  nodeId?: string,
  contentDir?: string,
): Promise<boolean> {
  if (nodeId && isDeclaredTypeNode(nodeId, contentDir ?? resolveContentPath())) {
    return true;
  }
  if (store && nodeId) return hasSetMembers(store, nodeId, contentDir);
  return false;
}

export async function graphGroupForNode(store: RelationshipReadStore, nodeId: string): Promise<string> {
  const node = await readStoreGetNode(store, nodeId);
  if (!node) return "Unknown";

  if (await isTypeTableNode(store, nodeId)) {
    const title = titleFromProperties(node.properties);
    return title === "Untitled" ? "TypeTable" : title;
  }

  const typeTitle = await primaryTypeTitleForInstance(store, nodeId);
  if (typeTitle) return typeTitle;

  return "Node";
}

/** Labels for graph export / visualization (derived from nearest type and node kind). */
export async function graphLabelsForNode(store: RelationshipReadStore, nodeId: string): Promise<string[]> {
  const node = await readStoreGetNode(store, nodeId);
  if (!node) return ["Unknown"];

  if (await isTypeTableNode(store, nodeId)) {
    return ["TypeTable"];
  }

  const typeTitle = await primaryTypeTitleForInstance(store, nodeId);
  if (typeTitle) return [typeTitle];

  return ["Node"];
}

/** Minimal properties so tests and tooling can mark a node as a type table without labels. */
export function typeTableMarkerProperties(title: string): Properties {
  return { title };
}

/** True when one of `allowedTypeIds` is among the target's (transitive) types. */
export async function nodeMatchesTargetTypes(
  store: RelationshipReadStore,
  targetNodeId: string,
  allowedTypeIds: readonly string[],
  contentDir?: string,
): Promise<boolean> {
  if (allowedTypeIds.length === 0) return true;
  const targetTypes = await typeIdsForInstance(store, targetNodeId, contentDir);
  return targetTypes.some((id) => allowedTypeIds.includes(id));
}
