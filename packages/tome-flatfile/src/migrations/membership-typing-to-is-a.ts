import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CORE_IS_A_TYPE_ID,
  CORE_MEMBERSHIP_TYPE_ID,
  isCoreRelationshipTypeId,
} from "../content/core-ontology";
import type { RelationshipEntry } from "../content/relationships-file";
import {
  emptyRelationshipTypesFile,
  normalizeRelationshipTypeId,
  parseRelationshipTypesFile,
  serializeRelationshipTypesFile,
  withCoreRelationshipTypes,
  type RelationshipTypesFile,
} from "../content/relationship-types-file";
import {
  contentModelDir,
  ontologyFilePath,
  relationshipTypesFilePath,
  tableSchemasFilePath,
  viewsFilePath,
} from "../content/paths";
import { ContentStore } from "../content/store";
import {
  childNodeId,
  isOrderedTraitType,
  isSetTraitType,
  parentNodeId,
} from "../relationship-type-traits";
import { loadWorkspaceFromContent } from "../workspace/load";

/**
 * Move a corpus's typing from generic set membership onto the core is-a relationship
 * (tome-spec core-ontology). Idempotent; live and archived trees alike.
 *
 * - **Typed targets** are `table-schemas.json` keys plus `ontology.json` `types.*` hubs.
 *   The archive hub is never a typed target.
 * - A **plain** set edge into a typed target becomes an is-a edge (same endpoints and
 *   properties; type at index 0).
 * - An **ordered** set edge into a typed target keeps its order and scalars and gains a bare
 *   is-a edge beside it (ordering moves in a later step).
 * - Any other edge of a **non-core plain** set type becomes core membership (for example a
 *   corpus-local set type used for the archive hub).
 * - `views.json` views on typed targets that name a plain set type switch to is-a.
 * - `associations.json` drops core ids, and non-core plain set types left with no
 *   relationships and no model references.
 */

export interface MembershipTypingMigrationReport {
  /** Plain set edges into a type table rewritten as is-a. */
  convertedToIsA: number;
  /** Bare is-a edges added beside ordered set edges. */
  addedIsABesideOrdered: number;
  /** Non-type edges of a corpus-local plain set type rewritten as core membership. */
  convertedToMembership: number;
  /** Views switched to is-a. */
  viewsUpdated: number;
  /** Relationship type ids removed from associations.json. */
  removedRelationshipTypes: string[];
  /** Live + archived relationship entries examined. */
  total: number;
}

export interface MembershipTypingMigrationOptions {
  /** Compute the report without writing anything. */
  dryRun?: boolean;
}

function readJson(path: string): unknown {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8")) as unknown;
}

function readCorpusRegistry(contentDir: string): RelationshipTypesFile {
  const path = relationshipTypesFilePath(contentDir);
  if (!existsSync(path)) return emptyRelationshipTypesFile();
  return parseRelationshipTypesFile(readFileSync(path, "utf-8"));
}

function typedTargetIds(contentDir: string): Set<string> {
  const ids = new Set<string>();
  const schemas = readJson(tableSchemasFilePath(contentDir)) as
    | { tables?: Record<string, unknown> }
    | null;
  for (const id of Object.keys(schemas?.tables ?? {})) ids.add(id);
  const ontology = readJson(ontologyFilePath(contentDir)) as
    | { types?: Record<string, unknown> }
    | null;
  for (const value of Object.values(ontology?.types ?? {})) {
    if (typeof value === "string" && value.trim()) ids.add(value.trim());
  }
  return ids;
}

function archiveHubId(contentDir: string): string | null {
  try {
    return loadWorkspaceFromContent(contentDir).archiveNodeId;
  } catch {
    return null;
  }
}

function edgeKey(entry: Pick<RelationshipEntry, "a" | "b" | "type">): string {
  return `${entry.a}\u0000${entry.b}\u0000${normalizeRelationshipTypeId(entry.type)}`;
}

interface TreeResult {
  entries: RelationshipEntry[];
  convertedToIsA: number;
  addedIsABesideOrdered: number;
  convertedToMembership: number;
  changed: boolean;
}

function migrateTree(
  entries: readonly RelationshipEntry[],
  registry: RelationshipTypesFile,
  typed: ReadonlySet<string>,
  archiveId: string | null,
): TreeResult {
  const out = new Map<string, RelationshipEntry>();
  const put = (entry: RelationshipEntry) => {
    const key = edgeKey(entry);
    const prior = out.get(key);
    // Merging two edges onto one is-a: keep every property, the original edge's first.
    out.set(
      key,
      prior
        ? { ...entry, properties: { ...(entry.properties ?? {}), ...(prior.properties ?? {}) } }
        : entry,
    );
  };
  let convertedToIsA = 0;
  let addedIsABesideOrdered = 0;
  let convertedToMembership = 0;
  const originalKeys = new Set(entries.map(edgeKey));

  for (const entry of entries) {
    const type = normalizeRelationshipTypeId(entry.type);
    const def = registry.relationshipTypes[type];
    if (!def || !isSetTraitType(def) || type === CORE_IS_A_TYPE_ID) {
      put(entry);
      continue;
    }
    const set = parentNodeId(def, entry);
    const member = childNodeId(def, entry);
    const intoType = typed.has(set) && set !== archiveId;

    if (intoType && isOrderedTraitType(def)) {
      put(entry);
      const isA: RelationshipEntry = { a: set, b: member, type: CORE_IS_A_TYPE_ID, properties: {} };
      if (!out.has(edgeKey(isA)) && !originalKeys.has(edgeKey(isA))) {
        addedIsABesideOrdered++;
      }
      put(isA);
      continue;
    }
    if (intoType) {
      put({ a: set, b: member, type: CORE_IS_A_TYPE_ID, properties: { ...(entry.properties ?? {}) } });
      convertedToIsA++;
      continue;
    }
    if (!isCoreRelationshipTypeId(type) && !isOrderedTraitType(def)) {
      put({
        a: set,
        b: member,
        type: CORE_MEMBERSHIP_TYPE_ID,
        properties: { ...(entry.properties ?? {}) },
      });
      convertedToMembership++;
      continue;
    }
    put(entry);
  }

  const next = [...out.values()];
  const changed =
    convertedToIsA + addedIsABesideOrdered + convertedToMembership > 0 ||
    next.length !== entries.length;
  return { entries: next, convertedToIsA, addedIsABesideOrdered, convertedToMembership, changed };
}

function migrateViews(
  contentDir: string,
  registry: RelationshipTypesFile,
  typed: ReadonlySet<string>,
  dryRun: boolean,
): number {
  const path = viewsFilePath(contentDir);
  if (!existsSync(path)) return 0;
  const raw = readFileSync(path, "utf-8");
  const data = JSON.parse(raw) as { views?: Array<Record<string, unknown>> };
  let updated = 0;
  for (const view of data.views ?? []) {
    const nodeId = typeof view.nodeId === "string" ? view.nodeId : "";
    const association = typeof view.association === "string" ? view.association.trim() : "";
    if (!typed.has(nodeId) || !association || association === CORE_IS_A_TYPE_ID) continue;
    const def = registry.relationshipTypes[association];
    if (!def || !isSetTraitType(def) || isOrderedTraitType(def)) continue;
    view.association = CORE_IS_A_TYPE_ID;
    updated++;
  }
  if (updated > 0 && !dryRun) writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, "utf-8");
  return updated;
}

/** Every model file's text except associations.json (to spot references to a type id). */
function otherModelText(contentDir: string): string {
  const dir = contentModelDir(contentDir);
  if (!existsSync(dir)) return "";
  const skip = relationshipTypesFilePath(contentDir);
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => join(dir, name))
    .filter((path) => path !== skip)
    .map((path) => readFileSync(path, "utf-8"))
    .join("\n");
}

export function migrateMembershipTypingToIsA(
  contentDir: string,
  options: MembershipTypingMigrationOptions = {},
): MembershipTypingMigrationReport {
  const dryRun = options.dryRun === true;
  const corpusRegistry = readCorpusRegistry(contentDir);
  const registry = withCoreRelationshipTypes(corpusRegistry);
  const typed = typedTargetIds(contentDir);
  const archiveId = archiveHubId(contentDir);
  const store = new ContentStore(contentDir);

  const live = store.readRelationshipsFile().relationships;
  const archived = store.readArchivedRelationships();
  const liveResult = migrateTree(live, registry, typed, archiveId);
  const archivedResult = migrateTree(archived, registry, typed, archiveId);

  if (!dryRun && (liveResult.changed || archivedResult.changed)) {
    store.writeRelationshipsFile(
      { version: 1, relationships: liveResult.entries },
      { archivedEntries: archivedResult.entries },
    );
  }

  const viewsUpdated = migrateViews(contentDir, registry, typed, dryRun);

  // Drop core ids and corpus-local plain set types that nothing uses any more.
  const remaining = [...liveResult.entries, ...archivedResult.entries];
  const usedTypes = new Set(remaining.map((e) => normalizeRelationshipTypeId(e.type)));
  const modelText = otherModelText(contentDir);
  const removedRelationshipTypes: string[] = [];
  for (const [id, def] of Object.entries(corpusRegistry.relationshipTypes)) {
    if (isCoreRelationshipTypeId(id)) {
      removedRelationshipTypes.push(id);
      continue;
    }
    const unusedPlainSet =
      isSetTraitType(def) &&
      !isOrderedTraitType(def) &&
      !usedTypes.has(id) &&
      !modelText.includes(id);
    if (unusedPlainSet) removedRelationshipTypes.push(id);
  }
  if (removedRelationshipTypes.length > 0 && !dryRun) {
    const next: RelationshipTypesFile = {
      version: corpusRegistry.version,
      relationshipTypes: Object.fromEntries(
        Object.entries(corpusRegistry.relationshipTypes).filter(
          ([id]) => !removedRelationshipTypes.includes(id),
        ),
      ),
    };
    writeFileSync(relationshipTypesFilePath(contentDir), serializeRelationshipTypesFile(next), "utf-8");
  }

  return {
    convertedToIsA: liveResult.convertedToIsA + archivedResult.convertedToIsA,
    addedIsABesideOrdered: liveResult.addedIsABesideOrdered + archivedResult.addedIsABesideOrdered,
    convertedToMembership: liveResult.convertedToMembership + archivedResult.convertedToMembership,
    viewsUpdated,
    removedRelationshipTypes: removedRelationshipTypes.sort(),
    total: live.length + archived.length,
  };
}
