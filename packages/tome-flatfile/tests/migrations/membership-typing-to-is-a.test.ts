import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { migrateMembershipTypingToIsA } from "../../src/migrations/membership-typing-to-is-a";
import { CORE_IS_A_TYPE_ID, CORE_MEMBERSHIP_TYPE_ID } from "../../src/content/core-ontology";
import { ContentStore } from "../../src/content/store";
import type { RelationshipEntry } from "../../src/content/relationships-file";
import { serializeRelationshipTypesFile } from "../../src/content/relationship-types-file";
import { serializeTableSchemasFile } from "../../src/content/table-schemas-file";
import { serializeWorkspaceFile, WORKSPACE_FILE_VERSION } from "../../src/workspace/workspace-file";
import { invalidateWorkspaceCache } from "../../src/workspace/load";

const LOCAL_SET = "01ARZ3NDEKTSV4RRFFQ69G5FA0"; // corpus-local plain set (imp-lab style)
const ORDERED_SET = "01ARZ3NDEKTSV4RRFFQ69G5FA1";
const FEATURES = "01ARZ3NDEKTSV4RRFFQ69G5FB0";
const SCENES = "01ARZ3NDEKTSV4RRFFQ69G5FB1";
const ONTOLOGY_HUB = "01ARZ3NDEKTSV4RRFFQ69G5FB2";
const ONTOLOGY_INSTANCE = "01ARZ3NDEKTSV4RRFFQ69G5FB3";
const PREDICATE_NODE = "01ARZ3NDEKTSV4RRFFQ69G5FB4";
const ARCHIVE = "01ARZ3NDEKTSV4RRFFQ69G5FB5";
const HOME = "01ARZ3NDEKTSV4RRFFQ69G5FB6";
const FEATURE_1 = "01ARZ3NDEKTSV4RRFFQ69G5FC0";
const FEATURE_2 = "01ARZ3NDEKTSV4RRFFQ69G5FC1";
const SCENE_1 = "01ARZ3NDEKTSV4RRFFQ69G5FC2";
const OLD_PAGE = "01ARZ3NDEKTSV4RRFFQ69G5FC3";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  invalidateWorkspaceCache();
});

function writeFixture(): string {
  const root = mkdtempSync(resolve(tmpdir(), "tome-is-a-migration-"));
  roots.push(root);
  mkdirSync(resolve(root, "model"), { recursive: true });
  mkdirSync(resolve(root, "data", "relationships"), { recursive: true });
  writeFileSync(
    resolve(root, "model", "associations.json"),
    serializeRelationshipTypesFile({
      version: 1,
      relationshipTypes: {
        [LOCAL_SET]: { perspectives: ["Members", "Member of"], traits: ["set"] },
        [ORDERED_SET]: { perspectives: ["Ordered", "Ordered in"], traits: ["set", "ordered"] },
      },
    }).replace(
      // Redeclare core membership the way existing corpora do (serializer strips core ids).
      '"associations": {',
      `"associations": {\n    "${CORE_MEMBERSHIP_TYPE_ID}": { "roles": ["Members", "Membership"], "traits": ["set"] },`,
    ),
  );
  writeFileSync(
    resolve(root, "model", "table-schemas.json"),
    serializeTableSchemasFile({
      version: 1,
      tables: { [FEATURES]: { columns: [] }, [SCENES]: { columns: [] } },
    }),
  );
  writeFileSync(
    resolve(root, "model", "ontology.json"),
    JSON.stringify({ version: 1, types: { ontology: ONTOLOGY_HUB } }),
  );
  writeFileSync(
    resolve(root, "model", "corpus.json"),
    serializeWorkspaceFile({
      version: WORKSPACE_FILE_VERSION,
      homeNodeId: HOME,
      archiveNodeId: ARCHIVE,
      protectedNodeIds: [HOME, ARCHIVE],
      graphExplorer: { defaultAnchorNodeId: HOME },
      staticSite: { homeNodeId: HOME },
      quickLinks: [],
    }),
  );
  writeFileSync(
    resolve(root, "model", "views.json"),
    JSON.stringify({
      version: 2,
      views: [
        { id: "a", nodeId: FEATURES, association: CORE_MEMBERSHIP_TYPE_ID, name: "A", sorts: [] },
        { id: "b", nodeId: SCENES, association: ORDERED_SET, name: "B", sorts: [] },
      ],
    }),
  );

  const store = new ContentStore(root);
  store.writeRelationshipsFile(
    {
      version: 1,
      relationships: [
        { a: FEATURES, b: FEATURE_1, type: CORE_MEMBERSHIP_TYPE_ID, properties: { priority: "High" } },
        { a: FEATURES, b: FEATURE_2, type: LOCAL_SET, properties: {} },
        { a: SCENES, b: SCENE_1, type: ORDERED_SET, properties: { order: 3, mood: "dark" } },
        { a: ONTOLOGY_HUB, b: ONTOLOGY_INSTANCE, type: CORE_MEMBERSHIP_TYPE_ID, properties: {} },
        { a: ONTOLOGY_INSTANCE, b: PREDICATE_NODE, type: CORE_MEMBERSHIP_TYPE_ID, properties: {} },
        { a: ARCHIVE, b: OLD_PAGE, type: LOCAL_SET, properties: {} },
      ],
    },
    { archivedEntries: [{ a: FEATURES, b: OLD_PAGE, type: CORE_MEMBERSHIP_TYPE_ID, properties: {} }] },
  );
  return root;
}

function sortEntries(entries: RelationshipEntry[]): RelationshipEntry[] {
  return entries
    .map((e) => ({ a: e.a, b: e.b, type: e.type, properties: e.properties ?? {} }))
    .sort((x, y) => `${x.a}${x.b}${x.type}`.localeCompare(`${y.a}${y.b}${y.type}`));
}

describe("migrateMembershipTypingToIsA", () => {
  test("rewrites typing onto is-a, keeps containment as membership, and cleans the model", () => {
    const root = writeFixture();
    const report = migrateMembershipTypingToIsA(root);

    expect(report).toMatchObject({
      convertedToIsA: 4, // two features, the ontology instance, the archived feature
      addedIsABesideOrdered: 1,
      convertedToMembership: 1, // archive edge of the local set type
      viewsUpdated: 1,
      removedRelationshipTypes: [CORE_MEMBERSHIP_TYPE_ID, LOCAL_SET].sort(),
    });

    const store = new ContentStore(root);
    expect(sortEntries(store.readRelationshipsFile().relationships)).toEqual(
      sortEntries([
        { a: FEATURES, b: FEATURE_1, type: CORE_IS_A_TYPE_ID, properties: { priority: "High" } },
        { a: FEATURES, b: FEATURE_2, type: CORE_IS_A_TYPE_ID, properties: {} },
        { a: SCENES, b: SCENE_1, type: ORDERED_SET, properties: { order: 3, mood: "dark" } },
        { a: SCENES, b: SCENE_1, type: CORE_IS_A_TYPE_ID, properties: {} },
        { a: ONTOLOGY_HUB, b: ONTOLOGY_INSTANCE, type: CORE_IS_A_TYPE_ID, properties: {} },
        // Activation (containment in an ontology instance) stays membership.
        { a: ONTOLOGY_INSTANCE, b: PREDICATE_NODE, type: CORE_MEMBERSHIP_TYPE_ID, properties: {} },
        // The archive hub is never a type; its local set type becomes core membership.
        { a: ARCHIVE, b: OLD_PAGE, type: CORE_MEMBERSHIP_TYPE_ID, properties: {} },
      ]),
    );
    expect(sortEntries(store.readArchivedRelationships())).toEqual([
      { a: FEATURES, b: OLD_PAGE, type: CORE_IS_A_TYPE_ID, properties: {} },
    ]);

    const views = JSON.parse(readFileSync(resolve(root, "model", "views.json"), "utf-8")) as {
      views: Array<{ association: string }>;
    };
    expect(views.views.map((v) => v.association)).toEqual([CORE_IS_A_TYPE_ID, ORDERED_SET]);

    const associations = JSON.parse(
      readFileSync(resolve(root, "model", "associations.json"), "utf-8"),
    ) as { associations: Record<string, unknown> };
    expect(Object.keys(associations.associations)).toEqual([ORDERED_SET]);
  });

  test("is idempotent", () => {
    const root = writeFixture();
    migrateMembershipTypingToIsA(root);
    const before = sortEntries(new ContentStore(root).readRelationshipsFile().relationships);
    const second = migrateMembershipTypingToIsA(root);
    expect(second).toMatchObject({
      convertedToIsA: 0,
      addedIsABesideOrdered: 0,
      convertedToMembership: 0,
      viewsUpdated: 0,
      removedRelationshipTypes: [],
    });
    expect(sortEntries(new ContentStore(root).readRelationshipsFile().relationships)).toEqual(before);
  });

  test("dry run writes nothing", () => {
    const root = writeFixture();
    const before = sortEntries(new ContentStore(root).readRelationshipsFile().relationships);
    const report = migrateMembershipTypingToIsA(root, { dryRun: true });
    expect(report.convertedToIsA).toBe(4);
    expect(sortEntries(new ContentStore(root).readRelationshipsFile().relationships)).toEqual(before);
  });
});
