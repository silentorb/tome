import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createTestContentFixture,
  destroyTestContentFixture,
  type TestContentFixture,
} from "tome-db/content";
import type { DormantStatus } from "tome-service-interfaces";
import { ExtensionServerRuntime, EXTENSIONS_CONFIG_ID } from "../../src/extensions/runtime";

/**
 * Dormant mode: any extension that fails to load (import, editor bundle, searcher open,
 * or the configuration itself) leaves the runtime reporting why, until a later reload
 * succeeds. Failures are bounded by time limits, never hangs.
 */
describe("ExtensionServerRuntime dormant mode", () => {
  let fixture: TestContentFixture;
  let contentPath: string;
  let modulesDir: string;
  let stamp = 0;

  const healthyExtension = {
    id: "fixture",
    enabled: true,
    editorModule: "tome-extension-fixture/editor",
    htmlModule: "tome-extension-fixture/html",
    serverModule: "tome-extension-fixture/server",
  };
  const healthyComponent = {
    id: "fixture.demo",
    roles: ["fixture.demo"],
    extensionId: "fixture",
    kind: "page-block",
    implementationId: "fixture-demo",
    label: "Fixture block",
    enabled: true,
  };

  /** Write extensions.json with a distinct mtime, so ensureLoaded() sees a change. */
  function writeConfig(config: Record<string, unknown>): void {
    const path = join(contentPath, "model", "extensions.json");
    writeFileSync(path, JSON.stringify({ version: 1, ...config }, null, 2), "utf-8");
    stamp += 1;
    const time = new Date(Date.now() + stamp * 1000);
    utimesSync(path, time, time);
  }

  function writeHealthyConfig(): void {
    writeConfig({ extensions: [healthyExtension], components: [healthyComponent] });
  }

  /** Healthy config plus one extra extension using a module file from modulesDir. */
  function writeConfigWith(extension: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    writeConfig({
      extensions: [healthyExtension, extension],
      components: [healthyComponent, ...((extra.components as unknown[]) ?? [])],
    });
  }

  function moduleFile(name: string, source: string): string {
    const path = join(modulesDir, name);
    writeFileSync(path, source, "utf-8");
    return path;
  }

  beforeAll(async () => {
    fixture = await createTestContentFixture("tome-ext-dormant-");
    contentPath = join(fixture.tempDir, "content");
    mkdirSync(join(contentPath, "model"), { recursive: true });
    modulesDir = join(fixture.tempDir, "modules");
    mkdirSync(modulesDir, { recursive: true });
  });

  afterAll(async () => {
    await destroyTestContentFixture(fixture);
  });

  test("a clean load is operating", async () => {
    writeHealthyConfig();
    const runtime = new ExtensionServerRuntime(contentPath);
    await runtime.ensureLoaded();
    expect(runtime.getDormantStatus()).toBeNull();
    const result = await runtime.invokeExtension("fixture.demo", { ping: 1 });
    expect(result.ok).toBe(true);
  });

  test("an import that throws goes dormant with an import failure", async () => {
    const throwing = moduleFile("throws.ts", 'throw new Error("fixture import failure");\n');
    writeConfigWith({ id: "broken", enabled: true, serverModule: throwing });
    const runtime = new ExtensionServerRuntime(contentPath);
    await runtime.ensureLoaded();
    const status = runtime.getDormantStatus();
    expect(status?.reason).toBe("extensions");
    expect(status?.failures).toEqual([
      { extensionId: "broken", stage: "import", message: expect.stringContaining("fixture import failure") },
    ]);
    expect(status?.message).toContain("broken");
  });

  test("an import that never settles fails within the time limit", async () => {
    const hanging = moduleFile(
      "hangs.ts",
      "await new Promise(() => {});\nexport function register() {}\n",
    );
    writeConfigWith({ id: "stuck", enabled: true, serverModule: hanging });
    const runtime = new ExtensionServerRuntime(
      contentPath, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      { importTimeoutMs: 200 },
    );
    const started = performance.now();
    await runtime.ensureLoaded();
    expect(performance.now() - started).toBeLessThan(15_000);
    const failures = runtime.getLoadFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ extensionId: "stuck", stage: "import" });
    expect(failures[0]!.message).toMatch(/timed out after 200ms/);
  });

  test("an editor bundle that can't build in time is an editor_bundle failure", async () => {
    writeHealthyConfig();
    const runtime = new ExtensionServerRuntime(
      contentPath, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      { bundleTimeoutMs: 1 },
    );
    await runtime.ensureLoaded();
    const failures = runtime.getLoadFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ extensionId: "fixture", stage: "editor_bundle" });
    expect(failures[0]!.message).toMatch(/timed out/);
  });

  test("a searcher whose open throws is a searcher failure", async () => {
    const searcher = moduleFile(
      "searcher.ts",
      [
        "export function register(host) {",
        "  host.registerSearcher({",
        '    implementationId: "failing-search",',
        '    open() { throw new Error("search index unavailable"); },',
        "  });",
        "}",
        "",
      ].join("\n"),
    );
    writeConfigWith(
      { id: "search", enabled: true, searcherModule: searcher },
      {
        components: [
          {
            id: "search.searcher",
            extensionId: "search",
            kind: "searcher",
            implementationId: "failing-search",
            label: "Failing search",
            enabled: true,
          },
        ],
      },
    );
    const runtime = new ExtensionServerRuntime(contentPath);
    await runtime.ensureLoaded();
    expect(runtime.getLoadFailures()).toEqual([
      { extensionId: "search", stage: "searcher", message: "search index unavailable" },
    ]);
  });

  test("an invalid configuration is a configuration failure", async () => {
    // Two searchers without a role map is rejected by the manifest resolver.
    const searcher = moduleFile("noop-searcher.ts", "export function register() {}\n");
    writeConfig({
      extensions: [
        { id: "a", enabled: true, searcherModule: searcher },
        { id: "b", enabled: true, searcherModule: searcher },
      ],
      components: ["a", "b"].map((id) => ({
        id: `${id}.searcher`,
        extensionId: id,
        kind: "searcher",
        implementationId: id,
        label: id,
        enabled: true,
      })),
    });
    const runtime = new ExtensionServerRuntime(contentPath);
    await runtime.ensureLoaded();
    const failures = runtime.getLoadFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ extensionId: EXTENSIONS_CONFIG_ID, stage: "configuration" });
  });

  test("operating → dormant → operating follows configuration changes", async () => {
    const changes: (DormantStatus | null)[] = [];
    writeHealthyConfig();
    const runtime = new ExtensionServerRuntime(
      contentPath, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      { onDormantChange: (status) => changes.push(status) },
    );
    await runtime.ensureLoaded();
    expect(runtime.getDormantStatus()).toBeNull();

    const throwing = moduleFile("throws-2.ts", 'throw new Error("broken again");\n');
    writeConfigWith({ id: "broken", enabled: true, serverModule: throwing });
    await runtime.ensureLoaded();
    expect(runtime.getDormantStatus()?.failures[0]?.extensionId).toBe("broken");

    writeHealthyConfig();
    await runtime.ensureLoaded();
    expect(runtime.getDormantStatus()).toBeNull();
    const result = await runtime.invokeExtension("fixture.demo", { ping: 2 });
    expect(result.ok).toBe(true);

    expect(changes).toHaveLength(2);
    expect(changes[0]?.failures[0]?.extensionId).toBe("broken");
    expect(changes[1]).toBeNull();
  });

  test("concurrent ensureLoaded calls share one reload", async () => {
    writeHealthyConfig();
    let reloads = 0;
    const runtime = new ExtensionServerRuntime(
      contentPath, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      { onReloaded: () => (reloads += 1) },
    );
    await Promise.all([runtime.ensureLoaded(), runtime.ensureLoaded(), runtime.ensureLoaded()]);
    expect(reloads).toBe(1);
  });

  test("watching extensions.json enters dormant mode without a request", async () => {
    writeHealthyConfig();
    const runtime = new ExtensionServerRuntime(contentPath);
    await runtime.ensureLoaded();
    runtime.startWatchingConfig();
    try {
      const throwing = moduleFile("throws-3.ts", 'throw new Error("watched failure");\n');
      writeConfigWith({ id: "watched", enabled: true, serverModule: throwing });
      const deadline = performance.now() + 10_000;
      while (runtime.getDormantStatus() === null && performance.now() < deadline) {
        await Bun.sleep(50);
      }
      expect(runtime.getDormantStatus()?.failures[0]?.extensionId).toBe("watched");
    } finally {
      runtime.stopWatchingConfig();
    }
  });
});
