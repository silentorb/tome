import { existsSync, readFileSync } from "node:fs";
import {
  childNodeId,
  isSetTraitEntry,
  parentNodeId,
} from "../relationship-type-traits";
import { relationshipTypesFilePath } from "../content/paths";
import { CORE_IS_A_TYPE_ID } from "../content/core-ontology";
import {
  emptyRelationshipTypesFile,
  parseRelationshipTypesFile,
  withCoreRelationshipTypes,
  type RelationshipTypesFile,
} from "../content/relationship-types-file";
import type { RelationshipEntry } from "../content/relationships-file";

/**
 * Associations registry + core ontology only — must not call loadRelationshipTypesFromContent
 * (overlay recursion).
 */
export function loadAssociationsRegistry(contentDir: string): RelationshipTypesFile {
  const path = relationshipTypesFilePath(contentDir);
  if (!existsSync(path)) return withCoreRelationshipTypes(emptyRelationshipTypesFile());
  return withCoreRelationshipTypes(parseRelationshipTypesFile(readFileSync(path, "utf-8")));
}

/**
 * Kinds (is-a) and members (any other set-trait type) of `setId`. Pass `excludeIsA` for
 * containment-only questions such as ontology activation.
 */
export function setMembersFromEntries(
  setId: string,
  entries: readonly RelationshipEntry[],
  registry: RelationshipTypesFile,
  options?: { excludeIsA?: boolean },
): string[] {
  const members = new Set<string>();
  for (const entry of entries) {
    if (!isSetTraitEntry(registry, entry)) continue;
    if (options?.excludeIsA && entry.type.trim() === CORE_IS_A_TYPE_ID) continue;
    const def = registry.relationshipTypes[entry.type];
    const parent = parentNodeId(def, entry);
    const child = childNodeId(def, entry);
    if (parent === setId) members.add(child);
  }
  return [...members];
}

/**
 * Union of members of each ontology instance under types.ontology. Instances are the
 * ontology type table's kinds (is-a, or legacy membership); activation is containment only.
 */
export function activeOntologyMemberIds(
  ontologyTypeId: string,
  entries: readonly RelationshipEntry[],
  registry: RelationshipTypesFile,
): Set<string> {
  const ontologyInstances = new Set(setMembersFromEntries(ontologyTypeId, entries, registry));
  const active = new Set<string>();
  for (const ontologyId of ontologyInstances) {
    for (const memberId of setMembersFromEntries(ontologyId, entries, registry, {
      excludeIsA: true,
    })) {
      active.add(memberId);
    }
  }
  return active;
}
