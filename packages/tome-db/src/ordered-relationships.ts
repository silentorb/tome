import type { RelationshipReadStore } from "./graph-store/relationship-read";
import { listRelationshipsFromSource } from "./graph-store/relationship-read";
import type { Properties, Relationship } from "tome-graph-interfaces";
import type { TomeWriteContext } from "./content/write-context";
import { loadRelationshipTypesFromContent } from "tome-flatfile";
import {
  writeStoreContentDir,
  writeStoreMergeRelationshipProperties,
} from "./graph-store/relationship-write";
import {
  relationshipTypeIdFromTypeOrProjection,
  isOrderedTraitComposite,
  isOrderedSetProjectionType,
  orderedPropertyName,
  setRoleProjectionTypesForNode,
} from "tome-flatfile";
import { resolveContentPath } from "tome-flatfile";
import { findSetEdge, listSetMemberRowConnections } from "./set-membership";

export const ORDER_META_KEYS = new Set([
  "ordinal",
  "row_name",
  "order",
  "row_index",
  "number",
]);

function numericOrderValue(raw: unknown, fallback = Number.NaN): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  const parsed = Number.parseFloat(String(raw ?? ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function orderPropertyForProjection(
  contentDir: string,
  typeOrProjection: string,
): string | null {
  const registry = loadRelationshipTypesFromContent(contentDir);
  const composite = relationshipTypeIdFromTypeOrProjection(registry, typeOrProjection);
  if (!composite || !isOrderedTraitComposite(registry, composite)) return null;
  return orderedPropertyName(registry.relationshipTypes[composite]);
}

export async function listOrderedMemberConnections(
  db: RelationshipReadStore,
  setId: string,
  contentDir?: string,
): Promise<Relationship[]> {
  const dir = contentDir ?? resolveContentPath();
  const registry = loadRelationshipTypesFromContent(dir);
  return (await listSetMemberRowConnections(db, setId, dir)).filter((edge) => {
    const composite =
      relationshipTypeIdFromTypeOrProjection(registry, edge.type) ??
      (isOrderedTraitComposite(registry, edge.type) ? edge.type : null);
    return composite !== null && isOrderedTraitComposite(registry, composite);
  });
}

export async function maxOrderAtSet(
  db: RelationshipReadStore,
  setId: string,
  contentDir?: string,
): Promise<number> {
  return await maxOrderAmongMembers(db, setId, null, contentDir);
}

/**
 * Max membership order among set members. When `memberFilter` is set, only those
 * member ids are considered (e.g. members in the active Product scope).
 */
export async function maxOrderAmongMembers(
  db: RelationshipReadStore,
  setId: string,
  memberFilter: ReadonlySet<string> | null,
  contentDir?: string,
): Promise<number> {
  const dir = contentDir ?? resolveContentPath();
  let max = -1;
  for (const connection of await listOrderedMemberConnections(db, setId, dir)) {
    if (memberFilter && !memberFilter.has(connection.sourceNodeId)) continue;
    const registry = loadRelationshipTypesFromContent(dir);
    const composite =
      relationshipTypeIdFromTypeOrProjection(registry, connection.type) ?? connection.type;
    const property = orderedPropertyName(registry.relationshipTypes[composite]);
    const value = numericOrderValue(connection.properties[property], Number.NaN);
    if (Number.isFinite(value) && value > max) max = value;
  }
  return max;
}

export async function stampOrderIfMissing(
  ctx: TomeWriteContext,
  setId: string,
  memberId: string,
  props: Properties,
  projectionType?: string,
  memberFilter?: ReadonlySet<string> | null,
): Promise<Properties> {
  const dir = writeStoreContentDir(ctx.graphStore);
  const registry = loadRelationshipTypesFromContent(dir);
  const resolvedProjection =
    projectionType ?? setRoleProjectionTypesForNode(setId, dir)[1];
  const composite = relationshipTypeIdFromTypeOrProjection(registry, resolvedProjection);
  if (!composite || !isOrderedTraitComposite(registry, composite)) return props;
  const property = orderedPropertyName(registry.relationshipTypes[composite]);
  if (property in props) return props;
  const max = await maxOrderAmongMembers(ctx.graphStore, setId, memberFilter ?? null, dir);
  return { ...props, [property]: max + 1 };
}

/**
 * Rewrite sparse integer `order` values on ordered-trait set edges for the given row sequence.
 * Resolves each row via {@link findSetEdge}; merges only the order property.
 */
export async function applySparseSequenceRewrite(
  ctx: TomeWriteContext,
  setId: string,
  orderedRowIds: string[],
): Promise<void> {
  const store = ctx.graphStore;
  const dir = writeStoreContentDir(store);
  const [, memberProjection] = setRoleProjectionTypesForNode(setId, dir);
  const property = orderPropertyForProjection(dir, memberProjection);
  if (!property) return;

  for (let index = 0; index < orderedRowIds.length; index++) {
    const rowId = orderedRowIds[index]!;
    const edge = await findSetEdge(store, rowId, setId, dir);
    if (!edge) continue;
    const newOrder = (index + 1) * 10;
    await writeStoreMergeRelationshipProperties(
      store,
      edge.sourceNodeId,
      edge.targetNodeId,
      edge.type,
      { [property]: String(newOrder) },
    );
  }
}

/**
 * Rewrite sparse integer `order` values on each row's edge of a named member-side projection
 * (`sequence.memberToSequenceComposite`, e.g. member → group). Rows without such an edge are skipped.
 */
export async function applySparseSequenceRewriteOnEdges(
  ctx: TomeWriteContext,
  memberProjection: string,
  orderedRowIds: string[],
): Promise<void> {
  const store = ctx.graphStore;
  for (let index = 0; index < orderedRowIds.length; index++) {
    const rowId = orderedRowIds[index]!;
    const edges = await listRelationshipsFromSource(store, rowId, memberProjection);
    const edge = edges[0];
    if (!edge) continue;
    await writeStoreMergeRelationshipProperties(
      store,
      edge.sourceNodeId,
      edge.targetNodeId,
      edge.type,
      { order: String((index + 1) * 10) },
    );
  }
}

/** Whether any ordered set-trait relationship type has edges for this set (or views declare ordered). */
export function setUsesOrderedRelationshipType(setId: string, contentDir?: string): boolean {
  const dir = contentDir ?? resolveContentPath();
  const registry = loadRelationshipTypesFromContent(dir);
  const [setProjection] = setRoleProjectionTypesForNode(setId, dir);
  return isOrderedSetProjectionType(registry, setProjection);
}
