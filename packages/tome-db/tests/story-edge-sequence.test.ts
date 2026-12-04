/**
 * Composed tables that order members on story edges instead of ordered type-table membership:
 * scope tabs through the member's group (`scope.viaGroups`), tabs sorted by a scope-node property,
 * group headers sorted by `order` on the group → scope edge, and the intrinsic sequence carried by
 * the member → group edge (`sequence.memberToSequenceComposite`). With a direct scope link as well
 * (`scope.memberToScopeComposite`), members in no group join a scope directly.
 */
import { afterAll, describe, expect, test } from "bun:test";
import {
  CORE_IS_A_TYPE_ID,
  UNASSIGNED_GROUP_ID,
  UNASSIGNED_SCOPE_ID,
  type RelationshipTypeDefinition,
} from "tome-graph-interfaces";
import { VIEWS_FILE_VERSION } from "tome-flatfile";
import { getDatabaseViewDetail } from "../src/database-view";
import { openFlatfileQueryableGraphStore } from "../src/graph-store";
import { rewriteDatabaseSequence } from "../src/table-presentation/rewrite-sequence";
import {
  createTestContentFixture,
  destroyTestContentFixture,
  seedTestCompositeRelationships,
  seedTestDynamicProperties,
  seedTestNode,
  seedTestTableSchema,
  seedTestViews,
  type TestContentFixture,
} from "../src/content/test-helpers";

const SCENES_DB = "0000000000000000000000005D";
const PARTS_DB = "0000000000000000000000005Z";
const PRODUCTS_DB = "0000000000000000000000005S";
const SCENE_PART = "000000000000000000000000C4";
const PART_PRODUCT = "000000000000000000000000C5";
const SCENE_PRODUCT = "000000000000000000000000C6";

const bookA = "AAAAAAAAAAAAAAAAAAAAAAAAA1";
const bookB = "BBBBBBBBBBBBBBBBBBBBBBBBB1";
const partA1 = "1111111111111111111111111A";
const partA2 = "2222222222222222222222222A";
const partB1 = "1111111111111111111111111B";
const s1 = "3333333333333333333333333A";
const s2 = "3333333333333333333333333B";
const s3 = "3333333333333333333333333C";
const s4 = "3333333333333333333333333D";
const loose = "3333333333333333333333333E";
const direct = "3333333333333333333333333F";

/**
 * `productFirst`: the Part ↔ Product edge is stored a = Product, b = Part (Marloth's orientation),
 * so the group → scope hop runs against the stored direction (and likewise Scene ↔ Product).
 * `directScope`: the scope layer also reads Scene → Product, and "Direct scene" (in no part) links
 * to Book A that way.
 */
async function buildFixture(
  prefix: string,
  productFirst: boolean,
  directScope = false,
): Promise<TestContentFixture> {
  const fixture = await createTestContentFixture(prefix);
  for (const [id, title] of [
    [SCENES_DB, "Scenes"],
    [PARTS_DB, "Parts"],
    [PRODUCTS_DB, "Products"],
    [partA1, "Part A1"],
    [partA2, "Part A2"],
    [partB1, "Part B1"],
    [s1, "Scene 1"],
    [s2, "Scene 2"],
    [s3, "Scene 3"],
    [s4, "Scene 4"],
    [loose, "Loose scene"],
    [direct, "Direct scene"],
  ] as const) {
    await seedTestNode(fixture, { id, properties: { title } });
  }
  // Titles sort A before B; the `order` property puts Book B first.
  await seedTestNode(fixture, { id: bookA, properties: { title: "Book A", order: 2 } });
  await seedTestNode(fixture, { id: bookB, properties: { title: "Book B", order: 1 } });

  seedTestTableSchema(fixture, PRODUCTS_DB, [{ key: "order", name: "Order", type: "number" }]);
  seedTestTableSchema(fixture, PARTS_DB, [
    {
      key: "product",
      name: "Product",
      type: "relation",
      association: PART_PRODUCT,
      endpoint: productFirst ? 1 : 0,
    },
  ]);
  seedTestTableSchema(fixture, SCENES_DB, [
    { key: "part", name: "Part", type: "relation", association: SCENE_PART, endpoint: 0 },
    ...(directScope
      ? [
          {
            key: "product",
            name: "Product",
            type: "relation" as const,
            association: SCENE_PRODUCT,
            endpoint: productFirst ? (1 as const) : (0 as const),
          },
        ]
      : []),
  ]);

  const registry = fixture.ctx.store.readRelationshipTypesFile();
  registry.relationshipTypes[SCENE_PART] = {
    perspectives: ["Scenes", "Part"],
    endpoints: { 0: { typeId: SCENES_DB }, 1: { typeId: PARTS_DB } },
  } as RelationshipTypeDefinition;
  registry.relationshipTypes[PART_PRODUCT] = (
    productFirst
      ? {
          perspectives: ["Parts", "Product"],
          endpoints: { 0: { typeId: PRODUCTS_DB }, 1: { typeId: PARTS_DB } },
        }
      : {
          perspectives: ["Product", "Parts"],
          endpoints: { 0: { typeId: PARTS_DB }, 1: { typeId: PRODUCTS_DB } },
        }
  ) as RelationshipTypeDefinition;
  registry.relationshipTypes[SCENE_PRODUCT] = (
    productFirst
      ? {
          perspectives: ["Scenes", "Product"],
          endpoints: { 0: { typeId: PRODUCTS_DB }, 1: { typeId: SCENES_DB } },
        }
      : {
          perspectives: ["Product", "Scenes"],
          endpoints: { 0: { typeId: SCENES_DB }, 1: { typeId: PRODUCTS_DB } },
        }
  ) as RelationshipTypeDefinition;
  fixture.ctx.store.writeRelationshipTypesFile(registry);

  const isA = (type: string, instance: string) => ({
    a: type,
    b: instance,
    typeFromA: "Instances",
    typeFromB: "Types",
    relationshipTypeId: CORE_IS_A_TYPE_ID,
  });
  // Sequence values are strings, as the editor writes them (`order` is promoted only as text).
  const scenePart = (scene: string, part: string, order: number) => ({
    a: scene,
    b: part,
    typeFromA: "Scenes",
    typeFromB: "Part",
    relationshipTypeId: SCENE_PART,
    properties: { ordinal: 0, order: String(order) },
  });
  const partProduct = (part: string, product: string, order: number) => ({
    a: productFirst ? product : part,
    b: productFirst ? part : product,
    typeFromA: productFirst ? "Parts" : "Product",
    typeFromB: productFirst ? "Product" : "Parts",
    relationshipTypeId: PART_PRODUCT,
    properties: { ordinal: 0, order: String(order) },
  });

  await seedTestCompositeRelationships(fixture, [
    isA(PRODUCTS_DB, bookA),
    isA(PRODUCTS_DB, bookB),
    isA(PARTS_DB, partA1),
    isA(PARTS_DB, partA2),
    isA(PARTS_DB, partB1),
    isA(SCENES_DB, s1),
    isA(SCENES_DB, s2),
    isA(SCENES_DB, s3),
    isA(SCENES_DB, s4),
    isA(SCENES_DB, loose),
    // Part A2 comes before Part A1 in Book A (reverse of title order).
    partProduct(partA1, bookA, 20),
    partProduct(partA2, bookA, 10),
    partProduct(partB1, bookB, 10),
    scenePart(s1, partA1, 20),
    scenePart(s2, partA1, 10),
    scenePart(s3, partA2, 10),
    scenePart(s4, partB1, 10),
    isA(SCENES_DB, direct),
    ...(directScope
      ? [
          {
            a: productFirst ? bookA : direct,
            b: productFirst ? direct : bookA,
            typeFromA: productFirst ? "Scenes" : "Product",
            typeFromB: productFirst ? "Product" : "Scenes",
            relationshipTypeId: SCENE_PRODUCT,
            properties: { ordinal: 0 },
          },
        ]
      : []),
  ]);

  seedTestViews(fixture, {
    version: VIEWS_FILE_VERSION,
    views: [
      {
        nodeId: SCENES_DB,
        association: CORE_IS_A_TYPE_ID,
        presentation: {
          scope: {
            viaGroups: true,
            ...(directScope ? { memberToScopeComposite: SCENE_PRODUCT } : {}),
            sortProperty: "order",
            unassignedTitle: "No book",
          },
          groups: {
            memberToGroupComposite: SCENE_PART,
            groupTypeDatabaseId: PARTS_DB,
            groupToScopeComposite: PART_PRODUCT,
            unassignedGroupTitle: "Unassigned",
          },
          sequence: { memberToSequenceComposite: SCENE_PART },
        },
      },
    ],
  });
  seedTestDynamicProperties(fixture, []);
  return fixture;
}

type ViewDetail = Awaited<ReturnType<typeof getDatabaseViewDetail>>;

function layout(detail: ViewDetail) {
  return (detail?.groups ?? [])
    .filter((group) => group.rows.length > 0)
    .map((group) => [group.title, group.rows.map((row) => row.name)] as const);
}

const fixtures: TestContentFixture[] = [];
afterAll(async () => {
  for (const fixture of fixtures) await destroyTestContentFixture(fixture);
});

// SQL (editor and static site) runs on Marloth's orientation. The flatfile Imp executor behind the
// no-cache JS path can't hop against the stored direction, so that path uses the forward one.
for (const [backend, productFirst] of [
  ["sql", true],
  ["js", false],
] as const) {
  describe(`story-edge sequence, ${backend} path`, async () => {
    const fixture = await buildFixture(`tome-story-edge-${backend}-`, productFirst);
    fixtures.push(fixture);
    const dir = fixture.ctx.store.contentDir;
    const view = async (tabId?: string) =>
      await getDatabaseViewDetail(
        backend === "sql" ? fixture.ctx.graphStore : openFlatfileQueryableGraphStore({ contentPath: dir }),
        SCENES_DB,
        tabId,
        dir,
      );

    test("tabs come through the group's scope, sorted by the scope property, plus Unassigned", async () => {
      const detail = await view();
      expect(detail?.tabs.items.map((tab) => tab.label)).toEqual(["Book B", "Book A", "No book"]);
      expect(detail?.tabs.activeTabId).toBe(bookB);
    });

    test("groups follow the group → scope edge order and members their group edge order", async () => {
      const detail = await view(bookA);
      expect(layout(detail)).toEqual([
        ["Part A2", ["Scene 3"]],
        ["Part A1", ["Scene 2", "Scene 1"]],
      ]);
      // New rows join a via-groups scope through their group, never a direct scope edge.
      expect(detail?.presentation?.scopeRelationType).toBeUndefined();
      expect(detail?.presentation?.groupRelationType).toBeDefined();
    });

    test("the Unassigned tab lists members with no scoped group", async () => {
      const detail = await view(UNASSIGNED_SCOPE_ID);
      expect(detail?.rows.map((row) => row.name).sort()).toEqual(["Direct scene", "Loose scene"]);
      expect(detail?.groups?.find((g) => g.groupId === UNASSIGNED_GROUP_ID)?.rows.length).toBe(2);
    });
  });

  describe(`story-edge sequence with a direct scope link, ${backend} path`, async () => {
    const fixture = await buildFixture(`tome-story-edge-direct-${backend}-`, productFirst, true);
    fixtures.push(fixture);
    const dir = fixture.ctx.store.contentDir;
    const view = async (tabId?: string) =>
      await getDatabaseViewDetail(
        backend === "sql" ? fixture.ctx.graphStore : openFlatfileQueryableGraphStore({ contentPath: dir }),
        SCENES_DB,
        tabId,
        dir,
      );

    test("a member in no group joins its directly linked scope, under the Unassigned group", async () => {
      const detail = await view(bookA);
      expect(detail?.tabs.items.map((tab) => tab.label)).toEqual(["Book B", "Book A", "No book"]);
      expect(layout(detail)).toEqual([
        ["Part A2", ["Scene 3"]],
        ["Part A1", ["Scene 2", "Scene 1"]],
        ["Unassigned", ["Direct scene"]],
      ]);
      // New rows in a part join through the part; only rows outside any part link directly.
      expect(detail?.presentation?.scopeRelationType).toBeDefined();
      expect(detail?.presentation?.scopeViaGroups).toBe(true);
    });

    test("the Unassigned tab keeps only members with neither link", async () => {
      const detail = await view(UNASSIGNED_SCOPE_ID);
      expect(detail?.rows.map((row) => row.name)).toEqual(["Loose scene"]);
    });

    test("other scopes are unaffected", async () => {
      expect(layout(await view(bookB))).toEqual([["Part B1", ["Scene 4"]]]);
    });
  });
}

describe("story-edge sequence rewrite", async () => {
  const fixture = await buildFixture("tome-story-edge-rewrite-", true);
  fixtures.push(fixture);
  const dir = fixture.ctx.store.contentDir;
  const view = async (tabId: string) =>
    await getDatabaseViewDetail(fixture.ctx.graphStore, SCENES_DB, tabId, dir);

  test("rewriteDatabaseSequence stamps order on the member → group edge", async () => {
    // Displayed Book A sequence is [Scene 3, Scene 2, Scene 1]; swap the Part A1 scenes.
    await rewriteDatabaseSequence(fixture.ctx, SCENES_DB, {
      orderedRowIds: [s3, s1, s2],
      tabId: bookA,
    });
    expect(layout(await view(bookA))).toEqual([
      ["Part A2", ["Scene 3"]],
      ["Part A1", ["Scene 1", "Scene 2"]],
    ]);
    expect(fixture.ctx.store.findRelationship(s1, partA1, SCENE_PART)?.properties.order).toBe("20");
    // Typing edges carry no order.
    expect(
      fixture.ctx.store.findRelationship(SCENES_DB, s1, CORE_IS_A_TYPE_ID)?.properties.order,
    ).toBeUndefined();
  });

  test("a cross-group move gives the new group edge its order", async () => {
    // Drag Scene 2 from Part A1 to the end of Part A2: displayed order becomes [3, 2 | 1].
    await rewriteDatabaseSequence(fixture.ctx, SCENES_DB, {
      orderedRowIds: [s3, s2, s1],
      tabId: bookA,
      groupChange: { rowId: s2, targetGroupId: partA2 },
    });
    expect(layout(await view(bookA))).toEqual([
      ["Part A2", ["Scene 3", "Scene 2"]],
      ["Part A1", ["Scene 1"]],
    ]);
    expect(fixture.ctx.store.findRelationship(s2, partA1, SCENE_PART)).toBeNull();
    expect(fixture.ctx.store.findRelationship(s2, partA2, SCENE_PART)?.properties.order).toBe("20");
  });
});
