import { describe, expect, test } from "bun:test";
import {
  emptyViewsFile,
  parseViewsFile,
  serializeViewsFile,
  slugifyTabId,
  uniqueTabId,
  VIEWS_FILE_VERSION,
} from "../../src/content/views-file";

const TEST_MEMBER_OF_RELATIONSHIP_TYPE_ID = "000000000000000000000000A1";

describe("views-file", () => {
  test("round-trips custom and generated views", () => {
    const file = {
      version: VIEWS_FILE_VERSION,
      views: [
        {
          id: "all",
          nodeId: "DDDDDDDDDDDDDDDDDDDDDDDDDD",
          association: TEST_MEMBER_OF_RELATIONSHIP_TYPE_ID,
          name: "All",
          sorts: [{ column: "name", direction: "asc" as const }],
          properties: ["status"],
        },
        {
          nodeId: "EEEEEEEEEEEEEEEEEEEEEEEEEE",
          association: TEST_MEMBER_OF_RELATIONSHIP_TYPE_ID,
          presentation: {
            sequence: { excludeColumnKeys: ["order"] },
          },
        },
      ],
    };
    const parsed = parseViewsFile(serializeViewsFile(file));
    expect(parsed).toEqual(file);
  });

  test("rejects legacy hiddenColumns and columnOrder shapes", () => {
    const legacy = serializeViewsFile({
      version: VIEWS_FILE_VERSION,
      views: [
        {
          id: "all",
          nodeId: "DDDDDDDDDDDDDDDDDDDDDDDDDD",
          association: TEST_MEMBER_OF_RELATIONSHIP_TYPE_ID,
          name: "All",
          sorts: [{ column: "name", direction: "asc" }],
          hiddenColumns: ["priority"],
        },
      ],
    } as unknown as Parameters<typeof serializeViewsFile>[0]);
    expect(() => parseViewsFile(legacy)).toThrow("hiddenColumns is not supported");

    const columnOrder = serializeViewsFile({
      version: VIEWS_FILE_VERSION,
      views: [
        {
          id: "all",
          nodeId: "DDDDDDDDDDDDDDDDDDDDDDDDDD",
          association: TEST_MEMBER_OF_RELATIONSHIP_TYPE_ID,
          name: "All",
          sorts: [{ column: "name", direction: "asc" }],
          properties: { columnOrder: ["status"] },
        },
      ],
    } as unknown as Parameters<typeof serializeViewsFile>[0]);
    expect(() => parseViewsFile(columnOrder)).toThrow(
      "properties must be a string array (not { columnOrder })",
    );
  });

  test("round-trips scope via groups, scope sort property and a named sequence edge", () => {
    const file = {
      version: VIEWS_FILE_VERSION,
      views: [
        {
          nodeId: "EEEEEEEEEEEEEEEEEEEEEEEEEE",
          association: TEST_MEMBER_OF_RELATIONSHIP_TYPE_ID,
          presentation: {
            scope: { viaGroups: true, sortProperty: "order", unassignedTitle: "No book" },
            groups: {
              memberToGroupComposite: "000000000000000000000000B1",
              groupTypeDatabaseId: "FFFFFFFFFFFFFFFFFFFFFFFFFF",
              groupToScopeComposite: "000000000000000000000000B2",
              unassignedGroupTitle: "Unassigned",
            },
            sequence: { memberToSequenceComposite: "000000000000000000000000B1" },
          },
        },
      ],
    };
    expect(parseViewsFile(serializeViewsFile(file))).toEqual(file);
  });

  test("rejects invalid scope sources", () => {
    const withScope = (scope: Record<string, unknown>, groups?: Record<string, unknown>) =>
      serializeViewsFile({
        version: VIEWS_FILE_VERSION,
        views: [
          {
            nodeId: "EEEEEEEEEEEEEEEEEEEEEEEEEE",
            association: TEST_MEMBER_OF_RELATIONSHIP_TYPE_ID,
            presentation: { scope, ...(groups ? { groups } : {}) },
          },
        ],
      } as unknown as Parameters<typeof serializeViewsFile>[0]);
    const groups = {
      memberToGroupComposite: "000000000000000000000000B1",
      groupTypeDatabaseId: "FFFFFFFFFFFFFFFFFFFFFFFFFF",
      unassignedGroupTitle: "Unassigned",
    };
    expect(() => parseViewsFile(withScope({}))).toThrow(
      "set memberToScopeComposite, viaGroups, or both",
    );
    // Both: scope through the group, plus a direct link for members in no group.
    const both = { viaGroups: true, memberToScopeComposite: "000000000000000000000000B3" };
    const parsed = parseViewsFile(
      withScope(both, { ...groups, groupToScopeComposite: "000000000000000000000000B2" }),
    ).views[0];
    expect(parsed && "presentation" in parsed ? parsed.presentation?.scope : undefined).toEqual(both);
    expect(() => parseViewsFile(withScope({ viaGroups: true }, groups))).toThrow(
      "requires groups.groupToScopeComposite",
    );
    expect(() =>
      parseViewsFile(
        withScope({ memberToScopeComposite: "000000000000000000000000B2", sortProperty: "a-b" }),
      ),
    ).toThrow("sortProperty: must be a property key");
  });

  test("emptyViewsFile returns versioned empty views array", () => {
    expect(emptyViewsFile()).toEqual({ version: VIEWS_FILE_VERSION, views: [] });
  });

  test("slugifyTabId and uniqueTabId", () => {
    const ids = new Set<string>();
    expect(slugifyTabId("Prioritized")).toBe("prioritized");
    expect(uniqueTabId("all", ids)).toBe("all");
    ids.add("all");
    expect(uniqueTabId("all", ids)).toBe("all-2");
  });
});
