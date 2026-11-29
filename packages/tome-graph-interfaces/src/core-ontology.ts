/**
 * Canonical core ontology ids (tome-spec `docs/model/core-ontology.md`). Every Tome server
 * provides these relationship types, whatever its corpora declare.
 */

/** is-a: `(a, b)` means b is a kind of a (instance or subtype alike). Type at index 0. */
export const CORE_IS_A_TYPE_ID = "01TMEC0RE000000000000001SA";
export const CORE_IS_A_ROLE_IDS: readonly [string, string] = [
  "01TMEC0RE00000000001SAR000",
  "01TMEC0RE00000000001SAR001",
];

/** Generic containment (archive hub, ontology activation, non-type collections). Set at index 0. */
export const CORE_MEMBERSHIP_TYPE_ID = "01KXBNPNJDENZ9BXN5BYZ7JKPT";
export const CORE_MEMBERSHIP_ROLE_IDS: readonly [string, string] = [
  "01M4PPCCVGECZKA75NXZ5Z8E9W",
  "01M4PPCCVG47BV4XTX6Y5Q266Q",
];

/** Reserved: the type of types. Not materialized; typing doesn't depend on it. */
export const CORE_TYPE_NODE_ID = "01TMEC0RE0000000000000TYPE";

/** Projection from a type to its kinds (`{isA}:0`). */
export const CORE_IS_A_TYPE_TO_KIND_PROJECTION = `${CORE_IS_A_TYPE_ID}:0`;
/** Projection from a kind to its types (`{isA}:1`). */
export const CORE_IS_A_KIND_TO_TYPE_PROJECTION = `${CORE_IS_A_TYPE_ID}:1`;

export function isCoreRelationshipTypeId(id: string): boolean {
  const trimmed = id.trim();
  return trimmed === CORE_IS_A_TYPE_ID || trimmed === CORE_MEMBERSHIP_TYPE_ID;
}
