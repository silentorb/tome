import {
  CORE_IS_A_ROLE_IDS,
  CORE_IS_A_TYPE_ID,
  CORE_MEMBERSHIP_ROLE_IDS,
  CORE_MEMBERSHIP_TYPE_ID,
} from "tome-graph-interfaces";
import type { RelationshipTypeDefinition } from "./relationship-types-file";

/**
 * Core ontology definitions (tome-spec `docs/model/core-ontology.md`). Ids live in
 * tome-graph-interfaces so every package shares them; definitions live here with the
 * registry shape.
 */
export {
  CORE_IS_A_ROLE_IDS,
  CORE_IS_A_TYPE_ID,
  CORE_MEMBERSHIP_ROLE_IDS,
  CORE_MEMBERSHIP_TYPE_ID,
  CORE_TYPE_NODE_ID,
  CORE_IS_A_KIND_TO_TYPE_PROJECTION,
  CORE_IS_A_TYPE_TO_KIND_PROJECTION,
  isCoreRelationshipTypeId,
} from "tome-graph-interfaces";

/** Fresh copies of the core relationship-type definitions (callers may mutate). */
export function coreRelationshipTypeDefinitions(): Record<string, RelationshipTypeDefinition> {
  return {
    [CORE_IS_A_TYPE_ID]: {
      perspectives: ["Instances", { title: "Types", linkAdd: "Link type" }],
      roleIds: [CORE_IS_A_ROLE_IDS[0], CORE_IS_A_ROLE_IDS[1]],
      traits: ["set"],
    },
    [CORE_MEMBERSHIP_TYPE_ID]: {
      perspectives: ["Members", { title: "Membership", linkAdd: "Link set" }],
      roleIds: [CORE_MEMBERSHIP_ROLE_IDS[0], CORE_MEMBERSHIP_ROLE_IDS[1]],
      traits: ["set"],
    },
  };
}
