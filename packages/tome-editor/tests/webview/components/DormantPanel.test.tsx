import { describe, expect, test } from "bun:test";
import { render } from "@testing-library/react";
import { DormantPanel } from "../../../src/webview/components/DormantPanel";

describe("DormantPanel", () => {
  test("names the state, the reason and each failure", () => {
    const { container, getByRole } = render(
      <DormantPanel
        status={{
          reason: "extensions",
          message: "2 extensions failed to load (tome-query, search).",
          failures: [
            { extensionId: "tome-query", stage: "import", message: "ENOENT reading react" },
            { extensionId: "search", stage: "searcher", message: "index unavailable" },
          ],
        }}
      />,
    );
    expect(getByRole("alert").textContent).toContain("Tome is dormant");
    expect(container.textContent).toContain("2 extensions failed to load");
    const items = [...container.querySelectorAll(".tome-dormant-failures li")].map((li) => li.textContent);
    expect(items).toEqual([
      "tome-query (module import): ENOENT reading react",
      "search (searcher): index unavailable",
    ]);
  });
});
