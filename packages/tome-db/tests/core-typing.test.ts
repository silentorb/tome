import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { CORE_IS_A_TYPE_ID, CORE_MEMBERSHIP_TYPE_ID } from "tome-graph-interfaces";
import { projectionTypeForEndpoint } from "tome-flatfile";
import {
  createTestContentFixture,
  destroyTestContentFixture,
  seedTestCompositeRelationships,
  seedTestNode,
  seedTestTableSchema,
  TEST_ARCHIVE_NODE_ID,
  type TestContentFixture,
} from "../src/content/test-helpers";
import {
  isTypeTableNode,
  nearestTypeIdsForInstance,
  nodeMatchesTargetTypes,
  typeIdsForInstance,
} from "../src/node-capabilities";
import { getDatabaseViewDetail } from "../src/database-view";
import { createNode } from "../src/node-create";
import { buildPropertiesSection } from "../src/node-type-properties";
import { searchNodes } from "../src/queries";

const MONSTERS = "0000000000000000000000M0N0";
const BOSSES = "0000000000000000000000B0SS";
const BOSS_1 = "0000000000000000000000B001";
const GOBLIN = "0000000000000000000000G0B1";
const LEGACY_TABLE = "0000000000000000000000EG00";
const LEGACY_ROW = "0000000000000000000000EG01";
const LOOP_A = "0000000000000000000000CYCA";
const LOOP_B = "0000000000000000000000CYCB";
const LOOP_C = "0000000000000000000000CYCC";
const ARCHIVED_PAGE = "0000000000000000000000ARC1";

function isA(type: string, kind: string, properties: Record<string, string> = {}) {
  return {
    a: type,
    b: kind,
    typeFromA: "Instances",
    typeFromB: "Types",
    relationshipTypeId: CORE_IS_A_TYPE_ID,
    properties,
  };
}

describe("core is-a typing", () => {
  let fixture: TestContentFixture;

  beforeEach(async () => {
    fixture = await createTestContentFixture("tome-core-typing-");
    seedTestTableSchema(fixture, MONSTERS, [{ key: "danger", name: "Danger", type: "text" }]);
    seedTestTableSchema(fixture, BOSSES, [{ key: "phase", name: "Phase", type: "text" }]);
    seedTestTableSchema(fixture, LEGACY_TABLE, [{ key: "note", name: "Note", type: "text" }]);
    for (const [id, title] of [
      [MONSTERS, "Monsters"],
      [BOSSES, "Bosses"],
      [BOSS_1, "Dragon"],
      [GOBLIN, "Goblin"],
      [LEGACY_TABLE, "Legacy table"],
      [LEGACY_ROW, "Legacy row"],
      [LOOP_A, "Loop A"],
      [LOOP_B, "Loop B"],
      [LOOP_C, "Loop C"],
      [ARCHIVED_PAGE, "Old page"],
      [TEST_ARCHIVE_NODE_ID, "Archive"],
    ] as const) {
      await seedTestNode(fixture, { id, properties: { title } });
    }
    await seedTestCompositeRelationships(fixture, [
      isA(MONSTERS, BOSSES), // Bosses is a Monster (subtype)
      isA(BOSSES, BOSS_1, { phase: "2" }), // Dragon is a Boss (instance)
      isA(MONSTERS, GOBLIN, { danger: "low" }),
      // A is-a B, B is-a C, C is-a A.
      isA(LOOP_B, LOOP_A),
      isA(LOOP_C, LOOP_B),
      isA(LOOP_A, LOOP_C),
      {
        a: LEGACY_TABLE,
        b: LEGACY_ROW,
        typeFromA: "Members",
        typeFromB: "Membership",
        relationshipTypeId: CORE_MEMBERSHIP_TYPE_ID,
        properties: { note: "kept" },
      },
      {
        a: TEST_ARCHIVE_NODE_ID,
        b: ARCHIVED_PAGE,
        typeFromA: "Members",
        typeFromB: "Membership",
        relationshipTypeId: CORE_MEMBERSHIP_TYPE_ID,
      },
    ]);
  });

  afterEach(async () => {
    await destroyTestContentFixture(fixture);
  });

  const dir = () => fixture.ctx.store.contentDir;

  test("a node's types are the is-a closure; nearest types are direct only", async () => {
    expect((await typeIdsForInstance(fixture.ctx.cache, BOSS_1, dir())).sort()).toEqual(
      [BOSSES, MONSTERS].sort(),
    );
    expect(await nearestTypeIdsForInstance(fixture.ctx.cache, BOSS_1, dir())).toEqual([BOSSES]);
  });

  test("an is-a cycle terminates", async () => {
    expect((await typeIdsForInstance(fixture.ctx.cache, LOOP_A, dir())).sort()).toEqual(
      [LOOP_A, LOOP_B, LOOP_C].sort(),
    );
  });

  test("endpoint-style checks accept kinds of subtypes", async () => {
    expect(await nodeMatchesTargetTypes(fixture.ctx.cache, BOSS_1, [MONSTERS], dir())).toBe(true);
    expect(await nodeMatchesTargetTypes(fixture.ctx.cache, GOBLIN, [BOSSES], dir())).toBe(false);
  });

  test("search allowedTypeIds follows the is-a closure", async () => {
    const titles = (await searchNodes(fixture.ctx.cache, "", 20, [MONSTERS])).map((r) => r.title);
    expect(titles).toContain("Dragon");
    expect(titles).toContain("Goblin");
    expect(titles).toContain("Bosses");
    expect(titles).not.toContain("Loop A");
  });

  test("archive membership is not typing; legacy membership into a declared table is", async () => {
    expect(await typeIdsForInstance(fixture.ctx.cache, ARCHIVED_PAGE, dir())).toEqual([]);
    expect(await typeIdsForInstance(fixture.ctx.cache, LEGACY_ROW, dir())).toEqual([LEGACY_TABLE]);
    // The archive hub keeps its Members table (it is a set), without being a type.
    expect(await isTypeTableNode(fixture.ctx.cache, TEST_ARCHIVE_NODE_ID, dir())).toBe(true);
  });

  test("Members table lists nearest is-a kinds with their scalars", async () => {
    const view = await getDatabaseViewDetail(fixture.ctx.cache, MONSTERS, undefined, dir());
    expect(view?.memberSidePerspective).toBe(projectionTypeForEndpoint(CORE_IS_A_TYPE_ID, 1));
    const rows = new Map(view?.rows.map((r) => [r.nodeId, r]));
    expect([...rows.keys()].sort()).toEqual([BOSSES, GOBLIN].sort());
    expect(rows.get(GOBLIN)?.cells.danger).toBe("low");
  });

  test("Members table still lists legacy membership rows with their scalars", async () => {
    const view = await getDatabaseViewDetail(fixture.ctx.cache, LEGACY_TABLE, undefined, dir());
    expect(view?.rows.map((r) => r.nodeId)).toEqual([LEGACY_ROW]);
    expect(view?.rows[0]?.cells.note).toBe("kept");
  });

  test("Properties panel uses the nearest is-a type", async () => {
    const properties = await buildPropertiesSection(fixture.ctx.cache, BOSS_1, dir());
    expect(properties?.databaseId).toBe(BOSSES);
    expect(properties?.cells.phase).toBe("2");
  });

  test("add-row on a type table writes an is-a relationship", async () => {
    const result = await createNode(fixture.ctx, {
      title: "Troll",
      link: { kind: "database-row", databaseId: MONSTERS },
    });
    if (typeof result === "string") throw new Error(result);
    expect(fixture.ctx.store.findRelationship(result.id, MONSTERS, CORE_IS_A_TYPE_ID)).not.toBeNull();
    expect(fixture.ctx.store.findRelationship(result.id, MONSTERS, CORE_MEMBERSHIP_TYPE_ID)).toBeNull();
    expect(await typeIdsForInstance(fixture.ctx.cache, result.id, dir())).toEqual([MONSTERS]);
  });
});
