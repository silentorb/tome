import { mock, describe, expect, test } from "bun:test";
import { render, waitFor } from "@testing-library/react";
import type { ApiHealth, DormantStatus } from "../../src/shared/http-client";
import { ServerDormantError } from "../../src/shared/http-client";
import { withDormantReporting } from "../../src/webview/dormant-reporting";
import { makeNodePageDetail } from "./test-fixtures/node-page";
import { makeMockEditorApi } from "./test-fixtures/mock-api";

mock.module("../../src/webview/components/TomeEditor", () => ({
  TomeEditor: () => <div data-testid="tome-editor-stub" />,
}));

mock.module("react-force-graph-2d", () => ({
  default: () => <div data-testid="force-graph-stub" />,
}));

const dormant: DormantStatus = {
  reason: "extensions",
  message: "An extension failed to load (tome-query).",
  failures: [{ extensionId: "tome-query", stage: "import", message: "ENOENT reading react" }],
};

const record = makeNodePageDetail({ id: "0000000000000000000000002Z", title: "Example page" });

/** Test-controlled server state: dormant or operating. */
const server = { dormant: null as DormantStatus | null, corporaFail: false };

mock.module("../../src/webview/api/client", () => ({
  createEditorApi: () =>
    withDormantReporting({
      ...makeMockEditorApi(),
      getHealth: async (): Promise<ApiHealth> =>
        server.dormant
          ? { ok: true, ready: false, syncing: false, dormant: server.dormant }
          : { ok: true, ready: true, syncing: false },
      listCorpora: async () => {
        if (server.dormant && server.corporaFail) throw new ServerDormantError(server.dormant);
        return makeMockEditorApi().listCorpora();
      },
      getNode: async () => {
        if (server.dormant) throw new ServerDormantError(server.dormant);
        return record;
      },
    }),
}));

import { App } from "../../src/webview/App";

const POLL_WAIT = { timeout: 6000 };

describe("App dormant mode", () => {
  test("a dormant initial load shows the panel, then returns once operating", async () => {
    server.dormant = dormant;
    server.corporaFail = true;
    window.history.replaceState({}, "", "/?node=0000000000000000000000002Z");
    const { container } = render(<App />);

    await waitFor(() => expect(container.textContent).toContain("Tome is dormant"));
    expect(container.textContent).toContain("ENOENT reading react");

    server.dormant = null;
    await waitFor(
      () => expect(container.querySelector('[data-testid="tome-editor-stub"]')).toBeTruthy(),
      POLL_WAIT,
    );
    expect(container.textContent).not.toContain("Tome is dormant");
  });

  test("a page request that meets dormant mode switches to the panel", async () => {
    server.dormant = dormant;
    server.corporaFail = false;
    window.history.replaceState({}, "", "/?node=0000000000000000000000002Z");
    const { container } = render(<App />);

    await waitFor(() => expect(container.textContent).toContain("Tome is dormant"));
    expect(container.querySelector('[data-testid="tome-editor-stub"]')).toBeNull();
    server.dormant = null;
  });
});
