import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CORE_IS_A_ROLE_IDS,
  CORE_IS_A_TYPE_ID,
  CORE_MEMBERSHIP_ROLE_IDS,
  CORE_MEMBERSHIP_TYPE_ID,
  ContentStore,
  emptyRelationshipTypesFile,
  invalidateOntologyCache,
  invalidateRelationshipTypesCache,
  invalidateTableSchemasCache,
  invalidateViewsCache,
  isSetTraitComposite,
  loadRelationshipTypesFromContent,
  ontologyFilePath,
  parseRelationshipTypesFile,
  registerSetRelationshipType,
  relationshipTypesFilePath,
  serializeRelationshipTypesFile,
  setRoleRelationshipTypeForNode,
  tableSchemasFilePath,
  viewsFilePath,
  withCoreRelationshipTypes,
} from "../src/index";
import { serializeTableSchemasFile } from "../src/content/table-schemas-file";

const CORPUS_SET = "000000000000000000000000C1";
const TYPE_TABLE = "000000000000000000000000D1";
const ONTOLOGY_HUB = "000000000000000000000000D2";
const PLAIN_SET = "000000000000000000000000D3";
const VIEWED_TYPE = "000000000000000000000000D4";

const dirs: string[] = [];

function freshContent(): string {
  const dir = mkdtempSync(join(tmpdir(), "tome-core-ontology-"));
  dirs.push(dir);
  mkdirSync(join(dir, "model"), { recursive: true });
  invalidateRelationshipTypesCache();
  invalidateTableSchemasCache();
  invalidateOntologyCache();
  invalidateViewsCache();
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  invalidateRelationshipTypesCache();
  invalidateTableSchemasCache();
  invalidateOntologyCache();
  invalidateViewsCache();
});

describe("core ontology registry", () => {
  test("is-a and membership are always present, with canonical role ids and the set trait", () => {
    const dir = freshContent();
    const registry = loadRelationshipTypesFromContent(dir);
    expect(registry.relationshipTypes[CORE_IS_A_TYPE_ID]?.roleIds).toEqual([...CORE_IS_A_ROLE_IDS]);
    expect(registry.relationshipTypes[CORE_MEMBERSHIP_TYPE_ID]?.roleIds).toEqual([
      ...CORE_MEMBERSHIP_ROLE_IDS,
    ]);
    expect(isSetTraitComposite(registry, CORE_IS_A_TYPE_ID)).toBe(true);
    expect(isSetTraitComposite(registry, CORE_MEMBERSHIP_TYPE_ID)).toBe(true);
    expect(new ContentStore(dir).readRelationshipTypesFile().relationshipTypes[CORE_IS_A_TYPE_ID])
      .toBeDefined();
  });

  test("a corpus entry redeclaring a core id is ignored (core wins)", () => {
    const dir = freshContent();
    writeFileSync(
      relationshipTypesFilePath(dir),
      JSON.stringify({
        version: 1,
        associations: {
          [CORE_MEMBERSHIP_TYPE_ID]: {
            roles: ["Contains", "Contained by"],
            roleIds: [...CORE_MEMBERSHIP_ROLE_IDS],
            traits: ["set", "ordered"],
          },
        },
      }),
    );
    const def = loadRelationshipTypesFromContent(dir).relationshipTypes[CORE_MEMBERSHIP_TYPE_ID]!;
    expect(def.perspectives[0]).toBe("Members");
    expect(def.traits).toEqual(["set"]);
  });

  test("a corpus type reusing a core role id is rejected", () => {
    const file = parseRelationshipTypesFile(
      JSON.stringify({
        version: 1,
        associations: {
          [CORPUS_SET]: {
            roles: ["A", "B"],
            roleIds: [CORE_IS_A_ROLE_IDS[0], "000000000000000000000000C9"],
          },
        },
      }),
    );
    expect(() => withCoreRelationshipTypes(file)).toThrow(/duplicate relational role id/);
  });

  test("serialization never writes core ids into a corpus file", () => {
    const dir = freshContent();
    const store = new ContentStore(dir);
    const file = store.readRelationshipTypesFile();
    registerSetRelationshipType(file, { id: CORPUS_SET, perspectives: ["Cast", "Appears in"] });
    store.writeRelationshipTypesFile(file);
    const onDisk = JSON.parse(readFileSync(relationshipTypesFilePath(dir), "utf-8")) as {
      associations: Record<string, unknown>;
    };
    expect(Object.keys(onDisk.associations)).toEqual([CORPUS_SET]);
    expect(serializeRelationshipTypesFile(withCoreRelationshipTypes(emptyRelationshipTypesFile())))
      .not.toContain(CORE_IS_A_TYPE_ID);
  });
});

describe("setRoleRelationshipTypeForNode with the core ontology", () => {
  function seedModel(dir: string): void {
    const registry = emptyRelationshipTypesFile();
    registerSetRelationshipType(registry, { id: CORPUS_SET, perspectives: ["Cast", "Appears in"] });
    writeFileSync(relationshipTypesFilePath(dir), serializeRelationshipTypesFile(registry));
    writeFileSync(
      tableSchemasFilePath(dir),
      serializeTableSchemasFile({
        version: 1,
        tables: { [TYPE_TABLE]: { columns: [] }, [VIEWED_TYPE]: { columns: [] } },
      }),
    );
    writeFileSync(
      ontologyFilePath(dir),
      JSON.stringify({ version: 1, types: { ontology: ONTOLOGY_HUB } }),
    );
    writeFileSync(
      viewsFilePath(dir),
      JSON.stringify({
        version: 2,
        views: [{ id: "cast", nodeId: VIEWED_TYPE, association: CORPUS_SET, name: "Cast", sorts: [] }],
      }),
    );
  }

  test("declared type nodes resolve to is-a; other sets to core membership; views win", () => {
    const dir = freshContent();
    seedModel(dir);
    expect(setRoleRelationshipTypeForNode(TYPE_TABLE, dir)).toBe(CORE_IS_A_TYPE_ID);
    expect(setRoleRelationshipTypeForNode(ONTOLOGY_HUB, dir)).toBe(CORE_IS_A_TYPE_ID);
    // Even with a corpus-declared plain set type, plain sets don't become ambiguous.
    expect(setRoleRelationshipTypeForNode(PLAIN_SET, dir)).toBe(CORE_MEMBERSHIP_TYPE_ID);
    expect(setRoleRelationshipTypeForNode(VIEWED_TYPE, dir)).toBe(CORPUS_SET);
  });
});
