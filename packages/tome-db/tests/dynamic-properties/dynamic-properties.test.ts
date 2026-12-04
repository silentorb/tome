import { describe, expect, test, afterAll, beforeAll } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ContentStore, projectionTypeForEndpoint } from "tome-flatfile";
import { fileFromSeedInputs } from "tome-flatfile";
import { invalidateDynamicPropertiesCache } from "../../src/content/sync";
import { invalidateSchemaCache } from "tome-flatfile";
import { GraphDatabase, wrapSyncGraphDatabase } from "tome-sqlite";
import { typeTableMarkerProperties } from "../../src/node-capabilities";
import { getDatabaseViewDetail } from "../../src/database-view";
import { createTestContentFixture, destroyTestContentFixture, seedTestCompositeRelationships, seedTestDynamicProperties, seedTestIncludes, seedTestNode, seedTestRelationships, writeTestSetRelationshipTypes, TEST_MEMBER_OF_RELATIONSHIP_TYPE_ID, TEST_SCENES_PRODUCT_RELATIONSHIP_TYPE_ID, TEST_INSPIRATIONS_FEATURES_RELATIONSHIP_TYPE_ID } from "../../src/content/test-helpers";
import {
  buildAllSceneCountPrefetch,
  buildSceneCountByProductPrefetch,
  buildWeightedUsePrefetch,
  buildWonderPrefetch,
  resolveAllSceneCount,
  resolveSceneCountByProduct,
  resolveWeightedUse,
  resolveWonder,
} from "../../src/dynamic-properties/resolvers/index";

const THEME_ASSOCIATION_ID = "000000000000000000000000TH";
const SCENES_EDGE = "SCENES";
const PRODUCT_EDGE = projectionTypeForEndpoint(TEST_SCENES_PRODUCT_RELATIONSHIP_TYPE_ID, 0);
const FEATURES_EDGE = projectionTypeForEndpoint(TEST_INSPIRATIONS_FEATURES_RELATIONSHIP_TYPE_ID, 0);
const THEME_EDGE = projectionTypeForEndpoint(THEME_ASSOCIATION_ID, 0);

const LEGACY_CHARACTER_SCENE_PARAMS = {
  scenes_edge_label: SCENES_EDGE,
};

const LEGACY_CHARACTER_PRODUCT_PARAMS = {
  scenes_edge_label: SCENES_EDGE,
  product_edge_label: PRODUCT_EDGE,
  hide_legacy_keys: ["twold_scene_count"],
};

const LEGACY_INSPIRATION_WEIGHTED_PARAMS = {
  features_edge_label: FEATURES_EDGE,
  features_table_id: "0000000000000000000000002P",
};

const LEGACY_INSPIRATION_WONDER_PARAMS = {
  features_edge_label: FEATURES_EDGE,
  theme_edge_label: THEME_EDGE,
  theme_target_id: "0000000000000000000000000P",
};

describe("dynamic-properties resolvers", () => {
  const dir = mkdtempSync(join(tmpdir(), "tome-df-"));
  const dbPath = join(dir, "test.sqlite");
  const db = new GraphDatabase(dbPath);
  const cache = wrapSyncGraphDatabase(db);

  const CHAR_DB = "00000000000000000000000035";
  const INSP_DB = "0000000000000000000000000K";
  const FEAT_DB = "0000000000000000000000002P";
  const TWOLD = "0000000000000000000000002V";
  const OTHER_PRODUCT = "AAAAAAAAAAAAAAAAAAAAAAAAAA";
  const WONDERLAND = "0000000000000000000000000P";

  const character = "CCCCCCCCCCCCCCCCCCCCCCCCCC";
  const scene1 = "11111111111111111111111111";
  const scene2 = "22222222222222222222222222";
  const scene3 = "33333333333333333333333333";
  const inspiration = "44444444444444444444444444";
  const featureWonder = "55555555555555555555555555";
  const featurePlain = "66666666666666666666666666";

  beforeAll(async () => {
    const contentDir = join(dir, "content");
    mkdirSync(contentDir, { recursive: true });
    process.env.TOME_CONTENT_PATH = contentDir;
    writeTestSetRelationshipTypes(contentDir);
    const store = new ContentStore(contentDir);
    store.writeDynamicPropertiesFile(
      fileFromSeedInputs(
        [
          {
            id: "test-all-scene",
            owner: CHAR_DB,
            columnKey: "all_scene_count",
            columnName: "All Scene count",
            resolverId: "characters.allSceneCount",
                        params: LEGACY_CHARACTER_SCENE_PARAMS,
          },
          {
            id: "test-weighted-use",
            owner: INSP_DB,
            columnKey: "weighted_use",
            columnName: "Weighted Use",
            resolverId: "inspirations.weightedUse",
                        params: { ...LEGACY_INSPIRATION_WEIGHTED_PARAMS, features_table_id: FEAT_DB },
          },
          {
            id: "test-wonder",
            owner: INSP_DB,
            columnKey: "wonder",
            columnName: "Wonder",
            resolverId: "inspirations.wonder",
                        params: { ...LEGACY_INSPIRATION_WONDER_PARAMS, theme_target_id: WONDERLAND },
          },
        ],
        [
          {
            id: "test-scene-by-product",
            owner: CHAR_DB,
            columnKeyPattern: "scene_count__{productId}",
            columnNamePattern: "{productTitle} Scene count",
            resolverId: "characters.sceneCountByProduct",
                        params: LEGACY_CHARACTER_PRODUCT_PARAMS,
          },
        ],
      ),
    );
    invalidateDynamicPropertiesCache();
    db.upsertNode(CHAR_DB, { ...typeTableMarkerProperties("Characters") });
    db.upsertNode(INSP_DB, { ...typeTableMarkerProperties("Inspirations") });
    db.upsertNode(FEAT_DB, { ...typeTableMarkerProperties("Features") });
    db.upsertNode(TWOLD, { title: "TWOLD" });
    db.upsertNode(OTHER_PRODUCT, { title: "Other Book" });
    db.upsertNode(WONDERLAND, { title: "Wonderland" });

    db.upsertNode(character, { title: "James" });
    db.upsertRelationship(character, CHAR_DB, projectionTypeForEndpoint(TEST_MEMBER_OF_RELATIONSHIP_TYPE_ID, 1), { row_index: 0 });

    db.upsertNode(scene1, { title: "Scene A" });
    db.upsertNode(scene2, { title: "Scene B" });
    db.upsertNode(scene3, { title: "Scene C" });
    db.upsertRelationship(character, scene1, "SCENES", {});
    db.upsertRelationship(character, scene2, "SCENES", {});
    db.upsertRelationship(character, scene3, "SCENES", {});
    db.upsertRelationship(scene1, TWOLD, PRODUCT_EDGE, {});
    db.upsertRelationship(scene2, TWOLD, PRODUCT_EDGE, {});
    db.upsertRelationship(scene3, OTHER_PRODUCT, PRODUCT_EDGE, {});

    db.upsertNode(inspiration, { title: "Test Inspiration" });
    db.upsertRelationship(inspiration, INSP_DB, projectionTypeForEndpoint(TEST_MEMBER_OF_RELATIONSHIP_TYPE_ID, 1), { row_index: 0 });

    db.upsertNode(featureWonder, { title: "Adventure" });
    db.upsertNode(featurePlain, { title: "Plain" });
    db.upsertRelationship(featureWonder, FEAT_DB, projectionTypeForEndpoint(TEST_MEMBER_OF_RELATIONSHIP_TYPE_ID, 1), { priority: "Medium" });
    db.upsertRelationship(featurePlain, FEAT_DB, projectionTypeForEndpoint(TEST_MEMBER_OF_RELATIONSHIP_TYPE_ID, 1), { priority: "High" });
    db.upsertRelationship(inspiration, featureWonder, FEATURES_EDGE, {});
    db.upsertRelationship(inspiration, featurePlain, FEATURES_EDGE, {});
    db.upsertRelationship(featureWonder, WONDERLAND, THEME_EDGE, {});
  });

  test("all scene count", async () => {
    const ctx = { db: cache, owner: CHAR_DB, viewName: "All", rowNodeIds: [character] };
    const prefetch = await buildAllSceneCountPrefetch(ctx, LEGACY_CHARACTER_SCENE_PARAMS);
    expect(resolveAllSceneCount(ctx, {}, character, prefetch)).toBe("3");
  });

  test("scene count by product", async () => {
    const ctx = { db: cache, owner: CHAR_DB, viewName: "All", rowNodeIds: [character] };
    const prefetch = await buildSceneCountByProductPrefetch(ctx, LEGACY_CHARACTER_PRODUCT_PARAMS);
    expect(resolveSceneCountByProduct(ctx, {}, character, TWOLD, prefetch)).toBe("2");
    expect(resolveSceneCountByProduct(ctx, {}, character, OTHER_PRODUCT, prefetch)).toBe("1");
  });

  test("weighted use", async () => {
    const ctx = { db: cache, owner: INSP_DB, viewName: "Weighted", rowNodeIds: [inspiration] };
    const params = { ...LEGACY_INSPIRATION_WEIGHTED_PARAMS, features_table_id: FEAT_DB };
    const prefetch = await buildWeightedUsePrefetch(ctx, params);
    expect(resolveWeightedUse(ctx, {}, inspiration, prefetch)).toBe("6");
  });

  test("wonder count", async () => {
    const ctx = { db: cache, owner: INSP_DB, viewName: "Wonder", rowNodeIds: [inspiration] };
    const params = { ...LEGACY_INSPIRATION_WONDER_PARAMS, theme_target_id: WONDERLAND };
    const prefetch = await buildWonderPrefetch(ctx, params);
    expect(resolveWonder(ctx, {}, inspiration, prefetch)).toBe("1");
  });

  test("returns zero when composite param omitted despite composite edges in graph", async () => {
    const ctx = { db: cache, owner: INSP_DB, viewName: "Weighted", rowNodeIds: [inspiration] };
    expect(
      resolveWeightedUse(
        ctx,
        {},
        inspiration,
        await buildWeightedUsePrefetch(ctx, { features_table_id: FEAT_DB }),
      ),
    ).toBe("0");
  });

  test("returns zero for scene count when edge label param omitted", async () => {
    const ctx = { db: cache, owner: CHAR_DB, viewName: "All", rowNodeIds: [character] };
    const prefetch = await buildAllSceneCountPrefetch(ctx, {});
    expect(resolveAllSceneCount(ctx, {}, character, prefetch)).toBe("0");
  });

  test("database view integration for characters", async () => {
    const contentDir = join(dir, "content");
    const detail = await getDatabaseViewDetail(cache, CHAR_DB, undefined, contentDir);
    const james = detail?.rows.find((r) => r.nodeId === character);
    expect(james?.cells.all_scene_count).toBe("3");
    expect(james?.cells[`scene_count__${TWOLD}`]).toBe("2");
    expect(james?.cells[`scene_count__${OTHER_PRODUCT}`]).toBe("1");
    expect(detail?.columnDefs?.some((c) => c.key === `scene_count__${TWOLD}`)).toBe(true);
  });

  test("database view integration for inspirations", async () => {
    const contentDir = join(dir, "content");
    const detail = await getDatabaseViewDetail(cache, INSP_DB, undefined, contentDir);
    const row = detail?.rows.find((r) => r.nodeId === inspiration);
    expect(row?.cells.weighted_use).toBe("6");
    expect(row?.cells.wonder).toBe("1");
  });

  afterAll(async () => {
    delete process.env.TOME_CONTENT_PATH;
    invalidateDynamicPropertiesCache();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("dynamic-properties with composite relationships", async () => {
  const fixture = await createTestContentFixture("tome-df-composite-");
  const INSP_DB = "0000000000000000000000000K";
  const FEAT_DB = "0000000000000000000000002P";
  const WONDERLAND = "0000000000000000000000000P";
  const inspiration = "AAAAAAAAAAAAAAAAAAAAAAAAAA";
  const featureWonder = "BBBBBBBBBBBBBBBBBBBBBBBBBB";
  const featurePlain = "CCCCCCCCCCCCCCCCCCCCCCCCCC";

  beforeAll(async () => {
    process.env.TOME_CONTENT_PATH = fixture.ctx.store.contentDir;
    writeFileSync(
      join(fixture.ctx.store.contentDir, "model", "schema.json"),
      JSON.stringify({
        version: 1,
        relationshipRules: [],
        enums: {
          priority: {
            options: ["Low", "Medium", "High", "Consideration"],
            default: "Low",
            values: { Low: 1, Medium: 2, High: 4, Consideration: 0 },
          },
        },
      }),
    );
    invalidateSchemaCache();
    seedTestDynamicProperties(fixture, [
      {
        id: "inspirations-weighted-use",
        owner: INSP_DB,
        columnKey: "weighted_use",
        columnName: "Weighted Use",
        resolverId: "inspirations.weightedUse",
                params: {
          inspiration_feature_composite: "000000000000000000000000B2",
          features_edge_label: "FEATURES",
          features_table_id: FEAT_DB,
        },
      },
      {
        id: "inspirations-wonder",
        owner: INSP_DB,
        columnKey: "wonder",
        columnName: "Wonder",
        resolverId: "inspirations.wonder",
                params: {
          inspiration_feature_composite: "000000000000000000000000B2",
          features_edge_label: "FEATURES",
          theme_edge_label: projectionTypeForEndpoint(THEME_ASSOCIATION_ID, 0),
          theme_target_id: WONDERLAND,
        },
      },
    ]);
    await seedTestNode(fixture, { id: INSP_DB, properties: typeTableMarkerProperties("Inspirations") });
    await seedTestNode(fixture, { id: FEAT_DB, properties: typeTableMarkerProperties("Features") });
    await seedTestNode(fixture, { id: WONDERLAND, properties: { title: "Wonderland" } });
    await seedTestNode(fixture, { id: inspiration, properties: { title: "Test Inspiration" } });
    await seedTestNode(fixture, { id: featureWonder, properties: { title: "Adventure" } });
    await seedTestNode(fixture, { id: featurePlain, properties: { title: "Plain" } });
    await seedTestRelationships(fixture, [
      { source: inspiration, target: INSP_DB, type: "member_of", properties: { row_index: 0 } },
      { source: featureWonder, target: FEAT_DB, type: "member_of", properties: { priority: "Medium" } },
      { source: featurePlain, target: FEAT_DB, type: "member_of", properties: { priority: "High" } },
    ]);
    await seedTestCompositeRelationships(fixture, [
      {
        a: inspiration,
        b: featureWonder,
        typeFromA: "Inspirations",
        typeFromB: "Features",
        relationshipTypeId: TEST_INSPIRATIONS_FEATURES_RELATIONSHIP_TYPE_ID,
        properties: {},
      },
      {
        a: inspiration,
        b: featurePlain,
        typeFromA: "Inspirations",
        typeFromB: "Features",
        relationshipTypeId: TEST_INSPIRATIONS_FEATURES_RELATIONSHIP_TYPE_ID,
        properties: {},
      },
    ]);
    await seedTestCompositeRelationships(fixture, [
      {
        a: featureWonder,
        b: WONDERLAND,
        typeFromA: "Theme",
        typeFromB: "Theme",
        relationshipTypeId: THEME_ASSOCIATION_ID,
        properties: {},
      },
    ]);
  });

  test("weighted_use and wonder with production params and composite edges", async () => {
    const detail = await getDatabaseViewDetail(
      fixture.ctx.cache,
      INSP_DB,
      undefined,
      fixture.ctx.store.contentDir,
    );
    const row = detail?.rows.find((entry) => entry.nodeId === inspiration);
    expect(row?.cells.weighted_use).toBe("6");
    expect(row?.cells.wonder).toBe("1");
  });

  test("weighted_use returns zero when inspiration_feature_composite omitted", async () => {
    const ctx = {
      db: fixture.ctx.cache,
      owner: INSP_DB,
      viewName: "Weighted",
      rowNodeIds: [inspiration],
    };
    expect(
      resolveWeightedUse(
        ctx,
        {},
        inspiration,
        await buildWeightedUsePrefetch(ctx, { features_table_id: FEAT_DB }),
      ),
    ).toBe("0");
  });

  afterAll(async () => {
    delete process.env.TOME_CONTENT_PATH;
    invalidateDynamicPropertiesCache();
    await destroyTestContentFixture(fixture);
  });
});

describe("dynamic-properties character includes with product edges (Marloth regression)", async () => {
  const fixture = await createTestContentFixture("tome-df-char-includes-");
  const CHAR_DB = "00000000000000000000000035";
  const SCENES_DB = "0000000000000000000000000D";
  const PRODUCTS_DB = "0000000000000000000000000S";
  const TWOLD = "0000000000000000000000002V";
  const OTHER_PRODUCT = "BBBBBBBBBBBBBBBBBBBBBBBBBB";
  const character = "CCCCCCCCCCCCCCCCCCCCCCCCCC";
  const scene1 = "11111111111111111111111111";
  const scene2 = "22222222222222222222222222";

  const productionParams = {
    characters_scene_composite: "000000000000000000000000B9",
    scene_product_composite: "000000000000000000000000A3",
    scenes_edge_label: "SCENES",
    product_edge_label: "PRODUCT",
    scenes_table_id: SCENES_DB,
    products_table_id: PRODUCTS_DB,
  };

  beforeAll(async () => {
    process.env.TOME_CONTENT_PATH = fixture.ctx.store.contentDir;
    seedTestDynamicProperties(
      fixture,
      [
        {
          id: "characters-all-scene-count",
          owner: CHAR_DB,
          columnKey: "all_scene_count",
          columnName: "All Scene count",
          resolverId: "characters.allSceneCount",
                    params: {
            characters_scene_composite: "000000000000000000000000B9",
            scenes_edge_label: "SCENES",
            scenes_table_id: SCENES_DB,
          },
        },
      ],
      [
        {
          id: "characters-scene-count-by-product",
          owner: CHAR_DB,
          columnKeyPattern: "scene_count__{productId}",
          columnNamePattern: "{productTitle} Scene count",
          columnType: "number",
          resolverId: "characters.sceneCountByProduct",
                    params: productionParams,
        },
      ],
    );
    await seedTestNode(fixture, { id: CHAR_DB, properties: typeTableMarkerProperties("Characters") });
    await seedTestNode(fixture, { id: SCENES_DB, properties: typeTableMarkerProperties("Scenes") });
    await seedTestNode(fixture, { id: PRODUCTS_DB, properties: typeTableMarkerProperties("Products") });
    await seedTestNode(fixture, { id: TWOLD, properties: { title: "TWOLD" } });
    await seedTestNode(fixture, { id: OTHER_PRODUCT, properties: { title: "Other Book" } });
    await seedTestNode(fixture, { id: character, properties: { title: "James" } });
    await seedTestNode(fixture, { id: scene1, properties: { title: "Scene A" } });
    await seedTestNode(fixture, { id: scene2, properties: { title: "Scene B" } });
    await seedTestRelationships(fixture, [
      { source: character, target: CHAR_DB, type: "member_of" },
      { source: scene1, target: SCENES_DB, type: "ordered_member_of" },
      { source: scene2, target: SCENES_DB, type: "ordered_member_of" },
      { source: TWOLD, target: PRODUCTS_DB, type: "ordered_member_of" },
      { source: OTHER_PRODUCT, target: PRODUCTS_DB, type: "ordered_member_of" },
    ]);
    await seedTestCompositeRelationships(fixture, [
      { a: scene1, b: character, typeFromA: "Scenes", typeFromB: "Characters", relationshipTypeId: "000000000000000000000000B9", properties: {} },
      { a: scene2, b: character, typeFromA: "Scenes", typeFromB: "Characters", relationshipTypeId: "000000000000000000000000B9", properties: {} },
      { a: TWOLD, b: character, typeFromA: "Products", typeFromB: "Characters", properties: {} },
      { a: scene1, b: TWOLD, typeFromA: "Scenes", typeFromB: "Product", relationshipTypeId: TEST_SCENES_PRODUCT_RELATIONSHIP_TYPE_ID, properties: {} },
      { a: scene2, b: TWOLD, typeFromA: "Scenes", typeFromB: "Product", relationshipTypeId: TEST_SCENES_PRODUCT_RELATIONSHIP_TYPE_ID, properties: {} },
      { a: scene2, b: OTHER_PRODUCT, typeFromA: "Scenes", typeFromB: "Product", relationshipTypeId: TEST_SCENES_PRODUCT_RELATIONSHIP_TYPE_ID, properties: {} },
    ]);
  });

  test("scopes includes to scenes only and emits product dimensions only", async () => {
    const ctx = { db: fixture.ctx.cache, owner: CHAR_DB, viewName: "All", rowNodeIds: [character] };
    const allScenePrefetch = await buildAllSceneCountPrefetch(ctx, {
      characters_scene_composite: "000000000000000000000000B9",
      scenes_edge_label: "SCENES",
      scenes_table_id: SCENES_DB,
    });
    expect(resolveAllSceneCount(ctx, {}, character, allScenePrefetch)).toBe("2");

    const productPrefetch = await buildSceneCountByProductPrefetch(ctx, productionParams);
    expect(productPrefetch.dimensions.map((dimension) => dimension.id).sort()).toEqual(
      [OTHER_PRODUCT, TWOLD].sort(),
    );
    expect(productPrefetch.dimensions.some((dimension) => dimension.id === scene1)).toBe(false);
    expect(productPrefetch.dimensions.some((dimension) => dimension.id === scene2)).toBe(false);
    expect(resolveSceneCountByProduct(ctx, {}, character, TWOLD, productPrefetch)).toBe("2");
    expect(resolveSceneCountByProduct(ctx, {}, character, OTHER_PRODUCT, productPrefetch)).toBe("1");
  });

  test("database view has per-product columns only, not per-scene columns", async () => {
    const detail = await getDatabaseViewDetail(
      fixture.ctx.cache,
      CHAR_DB,
      undefined,
      fixture.ctx.store.contentDir,
    );
    const productColumnKeys =
      detail?.columnDefs
        ?.filter((column) => column.key.startsWith("scene_count__"))
        .map((column) => column.key) ?? [];
    expect(productColumnKeys.sort()).toEqual(
      [`scene_count__${OTHER_PRODUCT}`, `scene_count__${TWOLD}`].sort(),
    );
    const james = detail?.rows.find((row) => row.nodeId === character);
    expect(james?.cells.all_scene_count).toBe("2");
    expect(james?.cells[`scene_count__${TWOLD}`]).toBe("2");
    expect(james?.cells[`scene_count__${OTHER_PRODUCT}`]).toBe("1");
  });

  afterAll(async () => {
    delete process.env.TOME_CONTENT_PATH;
    invalidateDynamicPropertiesCache();
    await destroyTestContentFixture(fixture);
  });
});

describe("dynamic-properties scene count by product through parts", async () => {
  const fixture = await createTestContentFixture("tome-df-scene-part-product-");
  const CHAR_DB = "00000000000000000000000035";
  const SCENES_DB = "0000000000000000000000000D";
  const PARTS_DB = "0000000000000000000000000Z";
  const PRODUCTS_DB = "0000000000000000000000000S";
  const BOOK = "0000000000000000000000002V";
  const OTHER_BOOK = "BBBBBBBBBBBBBBBBBBBBBBBBBB";
  const PART_1 = "PPPPPPPPPPPPPPPPPPPPPPPPP1";
  const PART_2 = "PPPPPPPPPPPPPPPPPPPPPPPPP2";
  const character = "CCCCCCCCCCCCCCCCCCCCCCCCCC";
  const scene1 = "11111111111111111111111111";
  const scene2 = "22222222222222222222222222";
  const scene3 = "33333333333333333333333333";
  const scene4 = "44444444444444444444444444";

  // A scene's product is its part's product; scene4 is in no part and links to BOOK directly.
  const params = {
    characters_scene_composite: "000000000000000000000000B9",
    scene_product_composite: TEST_SCENES_PRODUCT_RELATIONSHIP_TYPE_ID,
    scene_part_composite: "000000000000000000000000A4",
    part_product_composite: "000000000000000000000000A5",
    scenes_table_id: SCENES_DB,
    products_table_id: PRODUCTS_DB,
  };

  beforeAll(async () => {
    process.env.TOME_CONTENT_PATH = fixture.ctx.store.contentDir;
    seedTestDynamicProperties(fixture, [], [
      {
        id: "characters-scene-count-by-product",
        owner: CHAR_DB,
        columnKeyPattern: "scene_count__{productId}",
        columnNamePattern: "{productTitle} Scene count",
        columnType: "number",
        resolverId: "characters.sceneCountByProduct",
        params,
      },
    ]);
    for (const [id, title] of [
      [BOOK, "Book"],
      [OTHER_BOOK, "Other Book"],
      [PART_1, "Part 1"],
      [PART_2, "Part 2"],
      [character, "James"],
      [scene1, "Scene 1"],
      [scene2, "Scene 2"],
      [scene3, "Scene 3"],
      [scene4, "Scene 4"],
    ] as const) {
      await seedTestNode(fixture, { id, properties: { title } });
    }
    await seedTestNode(fixture, { id: CHAR_DB, properties: typeTableMarkerProperties("Characters") });
    await seedTestNode(fixture, { id: SCENES_DB, properties: typeTableMarkerProperties("Scenes") });
    await seedTestNode(fixture, { id: PARTS_DB, properties: typeTableMarkerProperties("Parts") });
    await seedTestNode(fixture, { id: PRODUCTS_DB, properties: typeTableMarkerProperties("Products") });
    await seedTestRelationships(fixture, [
      { source: character, target: CHAR_DB, type: "member_of" },
      { source: scene1, target: SCENES_DB, type: "member_of" },
      { source: scene2, target: SCENES_DB, type: "member_of" },
      { source: scene3, target: SCENES_DB, type: "member_of" },
      { source: scene4, target: SCENES_DB, type: "member_of" },
      { source: BOOK, target: PRODUCTS_DB, type: "member_of" },
      { source: OTHER_BOOK, target: PRODUCTS_DB, type: "member_of" },
    ]);
    await seedTestCompositeRelationships(fixture, [
      { a: scene1, b: character, typeFromA: "Scenes", typeFromB: "Characters", relationshipTypeId: "000000000000000000000000B9", properties: {} },
      { a: scene2, b: character, typeFromA: "Scenes", typeFromB: "Characters", relationshipTypeId: "000000000000000000000000B9", properties: {} },
      { a: scene3, b: character, typeFromA: "Scenes", typeFromB: "Characters", relationshipTypeId: "000000000000000000000000B9", properties: {} },
      { a: scene1, b: PART_1, typeFromA: "Scenes", typeFromB: "Part", relationshipTypeId: "000000000000000000000000A4", properties: {} },
      { a: scene2, b: PART_1, typeFromA: "Scenes", typeFromB: "Part", relationshipTypeId: "000000000000000000000000A4", properties: {} },
      { a: scene3, b: PART_2, typeFromA: "Scenes", typeFromB: "Part", relationshipTypeId: "000000000000000000000000A4", properties: {} },
      { a: PART_1, b: BOOK, typeFromA: "Products", typeFromB: "Parts database", relationshipTypeId: "000000000000000000000000A5", properties: {} },
      { a: PART_2, b: OTHER_BOOK, typeFromA: "Products", typeFromB: "Parts database", relationshipTypeId: "000000000000000000000000A5", properties: {} },
      { a: scene4, b: character, typeFromA: "Scenes", typeFromB: "Characters", relationshipTypeId: "000000000000000000000000B9", properties: {} },
      { a: scene4, b: BOOK, typeFromA: "Scenes", typeFromB: "Product", relationshipTypeId: TEST_SCENES_PRODUCT_RELATIONSHIP_TYPE_ID, properties: {} },
    ]);
  });

  test("counts each scene under its part's product, or its direct product when in no part", async () => {
    const ctx = { db: fixture.ctx.cache, owner: CHAR_DB, viewName: "All", rowNodeIds: [character] };
    const prefetch = await buildSceneCountByProductPrefetch(ctx, params);
    expect(prefetch.dimensions.map((dimension) => dimension.id).sort()).toEqual(
      [BOOK, OTHER_BOOK].sort(),
    );
    expect(resolveSceneCountByProduct(ctx, {}, character, BOOK, prefetch)).toBe("3");
    expect(resolveSceneCountByProduct(ctx, {}, character, OTHER_BOOK, prefetch)).toBe("1");
  });

  afterAll(async () => {
    delete process.env.TOME_CONTENT_PATH;
    invalidateDynamicPropertiesCache();
    await destroyTestContentFixture(fixture);
  });
});

describe("dynamic-properties character composite relationships", async () => {
  const fixture = await createTestContentFixture("tome-df-char-composite-");
  const CHAR_DB = "00000000000000000000000035";
  const TWOLD = "0000000000000000000000002V";
  const OTHER_PRODUCT = "BBBBBBBBBBBBBBBBBBBBBBBBBB";
  const character = "CCCCCCCCCCCCCCCCCCCCCCCCCC";
  const scene1 = "11111111111111111111111111";
  const scene2 = "22222222222222222222222222";
  const scene3 = "33333333333333333333333333";

  const productionParams = {
    characters_scene_composite: "000000000000000000000000B9",
    scene_product_composite: "000000000000000000000000A3",
    scenes_edge_label: "SCENES",
    product_edge_label: "PRODUCT",
  };

  beforeAll(async () => {
    process.env.TOME_CONTENT_PATH = fixture.ctx.store.contentDir;
    seedTestDynamicProperties(
      fixture,
      [
        {
          id: "characters-all-scene-count",
          owner: CHAR_DB,
          columnKey: "all_scene_count",
          columnName: "All Scene count",
          resolverId: "characters.allSceneCount",
                    params: {
            characters_scene_composite: "000000000000000000000000B9",
            scenes_edge_label: "SCENES",
          },
        },
      ],
      [
        {
          id: "characters-scene-count-by-product",
          owner: CHAR_DB,
          columnKeyPattern: "scene_count__{productId}",
          columnNamePattern: "{productTitle} Scene count",
          columnType: "number",
          resolverId: "characters.sceneCountByProduct",
                    params: productionParams,
        },
      ],
    );
    await seedTestNode(fixture, { id: CHAR_DB, properties: typeTableMarkerProperties("Characters") });
    await seedTestNode(fixture, { id: TWOLD, properties: { title: "TWOLD" } });
    await seedTestNode(fixture, { id: OTHER_PRODUCT, properties: { title: "Other Book" } });
    await seedTestNode(fixture, { id: character, properties: { title: "James" } });
    await seedTestNode(fixture, { id: scene1, properties: { title: "Scene A" } });
    await seedTestNode(fixture, { id: scene2, properties: { title: "Scene B" } });
    await seedTestNode(fixture, { id: scene3, properties: { title: "Scene C" } });
    await seedTestRelationships(fixture, [
      { source: character, target: CHAR_DB, type: "member_of", properties: { row_index: 0 } },
    ]);
    await seedTestCompositeRelationships(fixture, [
      { a: scene1, b: character, typeFromA: "Scenes", typeFromB: "Characters", relationshipTypeId: "000000000000000000000000B9", properties: {} },
      { a: scene2, b: character, typeFromA: "Scenes", typeFromB: "Characters", relationshipTypeId: "000000000000000000000000B9", properties: {} },
      { a: scene3, b: character, typeFromA: "Scenes", typeFromB: "Characters", relationshipTypeId: "000000000000000000000000B9", properties: {} },
      { a: scene1, b: TWOLD, typeFromA: "Scenes", typeFromB: "Product", relationshipTypeId: TEST_SCENES_PRODUCT_RELATIONSHIP_TYPE_ID, properties: {} },
      { a: scene2, b: TWOLD, typeFromA: "Scenes", typeFromB: "Product", relationshipTypeId: TEST_SCENES_PRODUCT_RELATIONSHIP_TYPE_ID, properties: {} },
      { a: scene3, b: OTHER_PRODUCT, typeFromA: "Scenes", typeFromB: "Product", relationshipTypeId: TEST_SCENES_PRODUCT_RELATIONSHIP_TYPE_ID, properties: {} },
    ]);
  });

  test("all scene count and per-product columns via composite edges", async () => {
    const ctx = { db: fixture.ctx.cache, owner: CHAR_DB, viewName: "All", rowNodeIds: [character] };
    const allScenePrefetch = await buildAllSceneCountPrefetch(ctx, {
      characters_scene_composite: "000000000000000000000000B9",
      scenes_edge_label: "SCENES",
    });
    expect(resolveAllSceneCount(ctx, {}, character, allScenePrefetch)).toBe("3");

    const productPrefetch = await buildSceneCountByProductPrefetch(ctx, productionParams);
    expect(resolveSceneCountByProduct(ctx, {}, character, TWOLD, productPrefetch)).toBe("2");
    expect(resolveSceneCountByProduct(ctx, {}, character, OTHER_PRODUCT, productPrefetch)).toBe("1");
  });

  test("database view integration with composite character edges", async () => {
    const detail = await getDatabaseViewDetail(
      fixture.ctx.cache,
      CHAR_DB,
      undefined,
      fixture.ctx.store.contentDir,
    );
    const james = detail?.rows.find((row) => row.nodeId === character);
    expect(james?.cells.all_scene_count).toBe("3");
    expect(james?.cells[`scene_count__${TWOLD}`]).toBe("2");
    expect(james?.cells[`scene_count__${OTHER_PRODUCT}`]).toBe("1");
  });

  afterAll(async () => {
    delete process.env.TOME_CONTENT_PATH;
    invalidateDynamicPropertiesCache();
    await destroyTestContentFixture(fixture);
  });
});
