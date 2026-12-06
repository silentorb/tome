import { existsSync, statSync, watch, type FSWatcher } from "node:fs";
import { basename, dirname } from "node:path";
import { extensionsFilePath } from "tome-db/content";
import type { ExtensionCorpusQueryServices } from "tome-interfaces/extension-services/corpus-query";
import type { ExtensionGraphMutateServices } from "tome-interfaces/extension-services/graph-mutate";
import type { ExtensionGraphQueryServices } from "tome-interfaces/extension-services/graph-query";
import type { ExtensionSchemaQueryServices } from "tome-interfaces/extension-services/schema-query";
import type { ExtensionExecuteImpServices } from "tome-interfaces/extension-services/execute-imp";
import type { EditorPageBlockModule } from "tome-interfaces/page-block/editor";
import type { HtmlPageBlockModule } from "tome-interfaces/page-block/html";
import type { ServerPageBlockModule } from "tome-interfaces/page-block/server";
import type {
  AuthenticationModule,
  AuthenticationProvider,
} from "tome-interfaces/authentication";
import type {
  AuthorizationHost,
  AuthorizationModule,
  Authorizer,
} from "tome-interfaces/authorization";
import type { SearcherModule, SearchRole, TomeSearch } from "tome-interfaces/search";
import { SEARCH_ROLES } from "tome-interfaces/search";
import type {
  DormantStatus,
  ExtensionLoadFailure,
  ExtensionLoadStage,
  TomeAuthorizationConfig,
} from "tome-service-interfaces";
import {
  findComponentById,
  loadExtensionsFromContent,
  loadWorkspaceFromContent,
  resolveExtensionsManifest,
  resolvePageBlockRole,
  spatialGraphNodeDimensionScale,
  schemaDiagramPageBlockServices,
  type ExtensionsManifest,
  type ResolvedExtensionComponent,
  type ResolvedSearcherComponent,
} from "tome-db";
import { PAGE_BLOCK_CONTENT_TYPE_JSON } from "tome-interfaces/page-block";
import type { AuthorizationRegistry } from "../authorization/registry";
import {
  AuthenticationHostImpl,
  EditorPageBlockHostImpl,
  SearcherHostImpl,
  ServerPageBlockHostImpl,
} from "./hosts";
import { HtmlPageBlockHostImpl } from "./html-host";
import {
  prepareEditorBodyWithPageBlocks,
  renderPageBlockHtmlForEditor,
} from "./page-block-markdown";
import { buildEditorBundleInSubprocess } from "./build-editor-bundle";
import { resolveExtensionModulePath } from "./resolve-extension-module";
import { editorBundleWatchRoot, maxSourceMtimeMs } from "./editor-bundle-mtime";
import { withTimeout } from "./timeout";
import type { PublicExtensionsManifest } from "tome-graph-interfaces";

export type { PublicExtensionsManifest };
export type { DormantStatus, ExtensionLoadFailure, ExtensionLoadStage };

/** Default time limit for importing one extension module. */
export const EXTENSION_IMPORT_TIMEOUT_MS = 30_000;
/** Default time limit for building one editor bundle. */
export const EDITOR_BUNDLE_TIMEOUT_MS = 120_000;
/** extensionId used for failures of extensions.json itself. */
export const EXTENSIONS_CONFIG_ID = "extensions.json";

export interface LoadedExtensionModules {
  extensionId: string;
  editorModule?: string;
  htmlModule?: string;
  serverModule?: string;
  searcherModule?: string;
  authenticationModule?: string;
  authorizationModule?: string;
}

export type ExtensionAuthenticationHooks = {
  createSession: (input: {
    accountNodeId: string;
  }) =>
    | { id: string; accountNodeId: string }
    | Promise<{ id: string; accountNodeId: string }>;
  sessionCookieHeader: (sessionId: string, req: Request) => string;
  resolveAccountNodeId?: (claim: {
    issuer: string;
    subject: string;
  }) => string | null | Promise<string | null>;
};

export type ExtensionAuthorizationOptions = {
  registry: AuthorizationRegistry;
  /** Built-in ids from server config; re-applied on each successful reload before extension authorizers. */
  builtIns?: TomeAuthorizationConfig | null;
};

export type ExtensionRuntimeOptions = {
  /** Time limit per extension module import (default EXTENSION_IMPORT_TIMEOUT_MS). */
  importTimeoutMs?: number;
  /** Time limit per editor bundle build (default EDITOR_BUNDLE_TIMEOUT_MS). */
  bundleTimeoutMs?: number;
  /** Called after a reload swaps in a new extension set (e.g. to re-sync searchers). */
  onReloaded?: () => void;
  /** Called when the server enters or leaves dormant mode (null = operating). */
  onDormantChange?: (status: DormantStatus | null) => void;
};

interface CachedEditorBundle {
  js: string;
  sourceMtimeMs: number;
}

/** Everything a reload produces; swapped in only when nothing failed. */
interface StagedExtensions {
  manifest: ExtensionsManifest;
  editorHost: EditorPageBlockHostImpl;
  htmlHost: HtmlPageBlockHostImpl;
  serverHost: ServerPageBlockHostImpl;
  searcherHost: SearcherHostImpl;
  authenticationHost: AuthenticationHostImpl;
  authorizers: Authorizer[];
  loadedModules: LoadedExtensionModules[];
  editorBundles: Map<string, CachedEditorBundle>;
  searchByComponentId: Map<string, TomeSearch>;
  searchByRole: Record<SearchRole, TomeSearch | null>;
  authenticationProvider: AuthenticationProvider | null;
}

type ModuleWithRegister<H> = {
  register?: (host: H) => void;
  default?: { register?: (host: H) => void };
};

/** Import an extension module and call its register(host). */
async function importAndRegister<H>(
  modulePath: string,
  host: H,
  timeoutMs: number,
): Promise<void> {
  const loaded = (await withTimeout(
    import(modulePath) as Promise<ModuleWithRegister<H>>,
    timeoutMs,
    `Importing ${modulePath}`,
  )) as ModuleWithRegister<H>;
  const register = loaded.register ?? loaded.default?.register;
  if (typeof register !== "function") {
    throw new Error(`Extension module ${modulePath} must export register(host)`);
  }
  register(host);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Serialize Bun.build across extensions — concurrent builds are flaky in long-lived server processes. */
let editorBuildChain: Promise<unknown> = Promise.resolve();

function enqueueEditorBuild<T>(fn: () => Promise<T>): Promise<T> {
  const run = editorBuildChain.then(fn, fn);
  editorBuildChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export type ExtensionSearcherHostHooks = {
  getQueryCache?: () => unknown;
  getSearcherBackend?: (dataStoreId: string) => unknown;
};

export class ExtensionServerRuntime {
  readonly #contentPath: string;
  readonly #getGraphQueryServices?: () => ExtensionGraphQueryServices | undefined;
  readonly #getSchemaQueryServices?: () => ExtensionSchemaQueryServices | undefined;
  readonly #getExecuteImpServices?: () => ExtensionExecuteImpServices | undefined;
  readonly #getCorpusQueryServices?: () => ExtensionCorpusQueryServices | undefined;
  readonly #getGraphMutateServices?: () => ExtensionGraphMutateServices | undefined;
  readonly #searcherHooks: ExtensionSearcherHostHooks;
  readonly #authenticationHooks: ExtensionAuthenticationHooks | undefined;
  readonly #authorization: ExtensionAuthorizationOptions | undefined;
  readonly #importTimeoutMs: number;
  readonly #bundleTimeoutMs: number;
  readonly #onReloaded?: () => void;
  readonly #onDormantChange?: (status: DormantStatus | null) => void;
  #editorHost = new EditorPageBlockHostImpl();
  #htmlHost = new HtmlPageBlockHostImpl();
  #serverHost = new ServerPageBlockHostImpl();
  #editorBundleCache = new Map<string, CachedEditorBundle>();
  readonly #editorBundleInflight = new Map<string, Promise<string | null>>();
  #manifest: ExtensionsManifest = {
    extensions: [],
    components: [],
    searchers: [],
    search: null,
    authenticationProvider: null,
  };
  #loadedModules: LoadedExtensionModules[] = [];
  #lastConfigMtime = -1;
  #reloadInflight: Promise<void> | null = null;
  #failures: ExtensionLoadFailure[] = [];
  #configWatcher: FSWatcher | null = null;
  #configWatchTimer: ReturnType<typeof setTimeout> | null = null;
  /** Opened searchers by component id (shared when one id fills both roles). */
  #searchByComponentId = new Map<string, TomeSearch>();
  #searchByRole: Record<SearchRole, TomeSearch | null> = {
    title: null,
    content: null,
  };
  #openedAuthenticationProvider: AuthenticationProvider | null = null;

  constructor(
    contentPath: string,
    getGraphQueryServices?: () => ExtensionGraphQueryServices | undefined,
    getSchemaQueryServices?: () => ExtensionSchemaQueryServices | undefined,
    getExecuteImpServices?: () => ExtensionExecuteImpServices | undefined,
    getGraphMutateServices?: () => ExtensionGraphMutateServices | undefined,
    getCorpusQueryServices?: () => ExtensionCorpusQueryServices | undefined,
    searcherHooks?: ExtensionSearcherHostHooks,
    authenticationHooks?: ExtensionAuthenticationHooks,
    authorization?: ExtensionAuthorizationOptions,
    options?: ExtensionRuntimeOptions,
  ) {
    this.#contentPath = contentPath;
    this.#getGraphQueryServices = getGraphQueryServices;
    this.#getSchemaQueryServices = getSchemaQueryServices;
    this.#getExecuteImpServices = getExecuteImpServices;
    this.#getGraphMutateServices = getGraphMutateServices;
    this.#getCorpusQueryServices = getCorpusQueryServices;
    this.#searcherHooks = searcherHooks ?? {};
    this.#authenticationHooks = authenticationHooks;
    this.#authorization = authorization;
    this.#importTimeoutMs = options?.importTimeoutMs ?? EXTENSION_IMPORT_TIMEOUT_MS;
    this.#bundleTimeoutMs = options?.bundleTimeoutMs ?? EDITOR_BUNDLE_TIMEOUT_MS;
    this.#onReloaded = options?.onReloaded;
    this.#onDormantChange = options?.onDormantChange;
  }

  get editorHost(): EditorPageBlockHostImpl {
    return this.#editorHost;
  }

  get htmlHost(): HtmlPageBlockHostImpl {
    return this.#htmlHost;
  }

  get manifest(): ExtensionsManifest {
    return this.#manifest;
  }

  /** Searcher bound to a role (`title` or `content`). */
  getSearch(role: SearchRole): TomeSearch | null {
    return this.#searchByRole[role];
  }

  /** @deprecated Prefer getSearch(role). Content role for callers that expect a single searcher. */
  get activeSearch(): TomeSearch | null {
    return this.#searchByRole.content;
  }

  isSearchAvailable(role: SearchRole = "content"): boolean {
    return this.#searchByRole[role] !== null;
  }

  /** Opened authentication provider, or null when none configured. */
  getAuthenticationProvider(): AuthenticationProvider | null {
    return this.#openedAuthenticationProvider;
  }

  /** Failures from the latest reload; empty while operating. */
  getLoadFailures(): ExtensionLoadFailure[] {
    return [...this.#failures];
  }

  /** Dormant status while the latest reload failed, else null. */
  getDormantStatus(): DormantStatus | null {
    if (this.#failures.length === 0) return null;
    return dormantStatusFor(this.#failures);
  }

  configMtime(): number {
    const path = extensionsFilePath(this.#contentPath);
    if (!existsSync(path)) return 0;
    return statSync(path).mtimeMs;
  }

  /**
   * Reload when extensions.json changed since the last reload. Concurrent callers share
   * one reload. Never throws for load failures: they put the runtime into dormant mode
   * (getDormantStatus) until a later reload succeeds.
   */
  ensureLoaded(): Promise<void> {
    if (this.#reloadInflight) return this.#reloadInflight;
    const mtime = this.configMtime();
    if (mtime === this.#lastConfigMtime) return Promise.resolve();
    this.#reloadInflight = this.reload().finally(() => {
      // Advance even after a failed reload: the next config change retries.
      this.#lastConfigMtime = mtime;
      this.#reloadInflight = null;
    });
    return this.#reloadInflight;
  }

  /**
   * Watch extensions.json and reload when it changes, so the runtime enters and leaves
   * dormant mode without waiting for a request.
   */
  startWatchingConfig(): void {
    if (this.#configWatcher) return;
    const file = extensionsFilePath(this.#contentPath);
    const dir = dirname(file);
    if (!existsSync(dir)) return;
    try {
      this.#configWatcher = watch(dir, (_event, filename) => {
        if (filename != null && String(filename) !== basename(file)) return;
        if (this.#configWatchTimer) clearTimeout(this.#configWatchTimer);
        this.#configWatchTimer = setTimeout(() => {
          this.#configWatchTimer = null;
          void this.ensureLoaded();
        }, 300);
      });
      this.#configWatcher.on("error", (err) => {
        console.error("[tome-extensions] extensions.json watch error:", err);
      });
    } catch (err: unknown) {
      console.error("[tome-extensions] could not watch extensions.json:", err);
    }
  }

  stopWatchingConfig(): void {
    if (this.#configWatchTimer) clearTimeout(this.#configWatchTimer);
    this.#configWatchTimer = null;
    this.#configWatcher?.close();
    this.#configWatcher = null;
  }

  /**
   * Load the configured extensions into a fresh staged set: import every module, build
   * every editor bundle, open searchers and the authentication provider. Swap the set in
   * only when everything worked; otherwise keep the previous set and go dormant.
   */
  async reload(): Promise<void> {
    const failures: ExtensionLoadFailure[] = [];
    const fail = (extensionId: string, stage: ExtensionLoadStage, err: unknown) => {
      failures.push({ extensionId, stage, message: errorMessage(err) });
    };

    let manifest: ExtensionsManifest;
    try {
      manifest = resolveExtensionsManifest(loadExtensionsFromContent(this.#contentPath));
    } catch (err: unknown) {
      fail(EXTENSIONS_CONFIG_ID, "configuration", err);
      this.#setFailures(failures);
      return;
    }

    const staged: StagedExtensions = {
      manifest,
      editorHost: new EditorPageBlockHostImpl(),
      htmlHost: new HtmlPageBlockHostImpl(),
      serverHost: new ServerPageBlockHostImpl(),
      searcherHost: new SearcherHostImpl(),
      authenticationHost: new AuthenticationHostImpl(),
      authorizers: [],
      loadedModules: [],
      editorBundles: new Map(),
      searchByComponentId: new Map(),
      searchByRole: { title: null, content: null },
      authenticationProvider: null,
    };
    const stagingAuthorizationHost: AuthorizationHost = {
      registerAuthorizer: (authorizer) => {
        staged.authorizers.push(authorizer);
      },
    };

    // 1. Imports.
    const importFailed = new Set<string>();
    const timeout = this.#importTimeoutMs;
    for (const extension of manifest.extensions) {
      staged.loadedModules.push({
        extensionId: extension.id,
        editorModule: extension.editorModule,
        htmlModule: extension.htmlModule,
        serverModule: extension.serverModule,
        searcherModule: extension.searcherModule,
        authenticationModule: extension.authenticationModule,
        authorizationModule: extension.authorizationModule,
      });
      try {
        if (extension.editorModule) {
          await importAndRegister(extension.editorModule, staged.editorHost, timeout);
        }
        if (extension.htmlModule) {
          await importAndRegister(extension.htmlModule, staged.htmlHost, timeout);
        }
        if (extension.serverModule) {
          await importAndRegister(extension.serverModule, staged.serverHost, timeout);
        }
        if (extension.searcherModule) {
          await importAndRegister(extension.searcherModule, staged.searcherHost, timeout);
        }
        if (extension.authenticationModule) {
          await importAndRegister(
            extension.authenticationModule,
            staged.authenticationHost,
            timeout,
          );
        }
        if (extension.authorizationModule && this.#authorization) {
          await importAndRegister(extension.authorizationModule, stagingAuthorizationHost, timeout);
        }
      } catch (err: unknown) {
        importFailed.add(extension.id);
        fail(extension.id, "import", err);
      }
    }

    // 2. Editor bundles (skipped for extensions whose import already failed).
    for (const extension of manifest.extensions) {
      if (!extension.editorModule || importFailed.has(extension.id)) continue;
      try {
        staged.editorBundles.set(
          extension.id,
          await this.#editorBundleFor(extension.id, extension.editorModule),
        );
      } catch (err: unknown) {
        fail(extension.id, "editor_bundle", err);
      }
    }

    // 3. Searchers and the authentication provider, only when everything else loaded.
    if (failures.length === 0) {
      await this.#openSearchersByRole(staged, fail);
      await this.#openAuthenticationProvider(staged, fail);
    }

    if (failures.length > 0) {
      await closeSearchers(staged.searchByComponentId.values());
      this.#setFailures(failures);
      return;
    }

    // Swap in the staged set.
    const previousSearchers = [...this.#searchByComponentId.values()];
    this.#manifest = staged.manifest;
    this.#editorHost = staged.editorHost;
    this.#htmlHost = staged.htmlHost;
    this.#serverHost = staged.serverHost;
    this.#loadedModules = staged.loadedModules;
    this.#editorBundleCache = staged.editorBundles;
    this.#editorBundleInflight.clear();
    this.#searchByComponentId = staged.searchByComponentId;
    this.#searchByRole = staged.searchByRole;
    this.#openedAuthenticationProvider = staged.authenticationProvider;
    if (this.#authorization) {
      // Deny baseline + built-in config, then extension authorizers may replace slots.
      this.#authorization.registry.resetAndApplyBuiltIns(this.#authorization.builtIns);
      for (const authorizer of staged.authorizers) {
        this.#authorization.registry.registerAuthorizer(authorizer);
      }
    }
    const kept = new Set(staged.searchByComponentId.values());
    await closeSearchers(previousSearchers.filter((search) => !kept.has(search)));
    this.#setFailures([]);
    this.#onReloaded?.();
  }

  #setFailures(failures: ExtensionLoadFailure[]): void {
    const wasDormant = this.#failures.length > 0;
    this.#failures = failures;
    if (failures.length > 0) {
      const status = dormantStatusFor(failures);
      console.error(
        `[tome-server] dormant: ${status.message}\n` +
          failures.map((f) => `  - ${f.extensionId} (${f.stage}): ${f.message}`).join("\n"),
      );
      this.#onDormantChange?.(status);
    } else if (wasDormant) {
      console.log("[tome-server] operating again: extensions loaded");
      this.#onDormantChange?.(null);
    }
  }

  /** Bundle for an extension, reusing the cached build while its sources are unchanged. */
  async #editorBundleFor(extensionId: string, editorModule: string): Promise<CachedEditorBundle> {
    const entrypoint = resolveExtensionModulePath(editorModule, this.#contentPath);
    const sourceMtimeMs = maxSourceMtimeMs(editorBundleWatchRoot(entrypoint));
    const cached = this.#editorBundleCache.get(extensionId);
    if (cached !== undefined && cached.sourceMtimeMs === sourceMtimeMs) return cached;
    const js = await enqueueEditorBuild(() => this.#buildEditorModule(extensionId, entrypoint));
    return { js, sourceMtimeMs };
  }

  async #openSearcherComponent(
    staged: StagedExtensions,
    component: ResolvedSearcherComponent,
  ): Promise<TomeSearch> {
    const registration = staged.searcherHost.get(component.implementationId);
    if (!registration) {
      throw new Error(
        `Searcher "${component.id}" implementation "${component.implementationId}" was not registered`,
      );
    }
    const dataStoreId =
      typeof component.params.dataStoreId === "string"
        ? component.params.dataStoreId.trim()
        : undefined;
    return registration.open({
      params: component.params,
      dataStoreId: dataStoreId || undefined,
      host: {
        getQueryCache: this.#searcherHooks.getQueryCache,
        getSearcherBackend: this.#searcherHooks.getSearcherBackend,
      },
    });
  }

  async #openSearchersByRole(
    staged: StagedExtensions,
    fail: (extensionId: string, stage: ExtensionLoadStage, err: unknown) => void,
  ): Promise<void> {
    const roleMap = staged.manifest.search;
    if (!roleMap) return;

    const byId = new Map(staged.manifest.searchers.map((s) => [s.id, s] as const));
    const uniqueIds = [...new Set(SEARCH_ROLES.map((role) => roleMap[role]))];

    for (const componentId of uniqueIds) {
      const component = byId.get(componentId);
      if (!component) continue;
      try {
        staged.searchByComponentId.set(
          componentId,
          await this.#openSearcherComponent(staged, component),
        );
      } catch (err: unknown) {
        fail(component.extensionId, "searcher", err);
      }
    }

    staged.searchByRole = {
      title: staged.searchByComponentId.get(roleMap.title) ?? null,
      content: staged.searchByComponentId.get(roleMap.content) ?? null,
    };
  }

  async #openAuthenticationProvider(
    staged: StagedExtensions,
    fail: (extensionId: string, stage: ExtensionLoadStage, err: unknown) => void,
  ): Promise<void> {
    const component = staged.manifest.authenticationProvider;
    if (!component) return;
    try {
      if (!this.#authenticationHooks) {
        throw new Error(
          `Authentication provider "${component.id}" is configured but the host has no session hooks`,
        );
      }
      const registration = staged.authenticationHost.get(component.implementationId);
      if (!registration) {
        throw new Error(
          `Authentication provider "${component.id}" implementation "${component.implementationId}" was not registered`,
        );
      }
      staged.authenticationProvider = await registration.open({
        params: component.params,
        createSession: this.#authenticationHooks.createSession,
        sessionCookieHeader: this.#authenticationHooks.sessionCookieHeader,
        resolveAccountNodeId: this.#authenticationHooks.resolveAccountNodeId,
      });
    } catch (err: unknown) {
      fail(component.extensionId, "authentication", err);
    }
  }

  getPublicManifest(apiBase = "/api"): PublicExtensionsManifest {
    return {
      components: this.#manifest.components.map((component) => {
        const registration = this.#editorHost.get(component.implementationId);
        const insertDefaultData = registration?.insertDefaultData?.();
        return {
          id: component.id,
          extensionId: component.extensionId,
          implementationId: component.implementationId,
          label: component.label,
          roles: component.roles,
          slashMenu: component.slashMenu,
          ...(registration?.interactive ? { interactive: true } : {}),
          ...(insertDefaultData !== undefined ? { insertDefaultData } : {}),
        };
      }),
      editorBundles: this.#manifest.extensions
        .filter((extension) => extension.editorModule)
        .map((extension) => ({
          extensionId: extension.id,
          url: `${apiBase}/extensions/${encodeURIComponent(extension.id)}/editor.js`,
        })),
    };
  }

  findComponent(componentId: string): ResolvedExtensionComponent | undefined {
    return findComponentById(this.#manifest, componentId);
  }

  resolvePageBlockRole(role: string): ResolvedExtensionComponent | undefined {
    return resolvePageBlockRole(this.#manifest, role);
  }

  async invokeExtension(
    componentId: string,
    input: unknown,
    nodeId?: string,
  ): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
    const component = this.findComponent(componentId);
    if (!component) {
      return { ok: false, error: "unknown component" };
    }
    const handler = this.#serverHost.get(component.implementationId);
    if (!handler) {
      return { ok: true, data: null };
    }
    const data = await handler.invoke(
      {
        component,
        nodeId,
        services: {
          graphQuery: this.#getGraphQueryServices?.(),
          graphMutate: this.#getGraphMutateServices?.(),
          schemaQuery: this.#getSchemaQueryServices?.(),
          executeImp: this.#getExecuteImpServices?.(),
          corpusQuery: this.#getCorpusQueryServices?.(),
        },
      },
      input,
    );
    return { ok: true, data };
  }

  async bundleEditorModule(extensionId: string): Promise<string | null> {
    const extension = this.#manifest.extensions.find((entry) => entry.id === extensionId);
    if (!extension?.editorModule) return null;

    const entrypoint = resolveExtensionModulePath(extension.editorModule, this.#contentPath);
    const sourceMtimeMs = maxSourceMtimeMs(editorBundleWatchRoot(entrypoint));

    const cached = this.#editorBundleCache.get(extensionId);
    if (cached !== undefined && cached.sourceMtimeMs === sourceMtimeMs) {
      return cached.js;
    }

    const inflight = this.#editorBundleInflight.get(extensionId);
    if (inflight) return inflight;

    const cache = this.#editorBundleCache;
    const buildPromise = enqueueEditorBuild(() =>
      this.#buildEditorModule(extensionId, entrypoint),
    ).then((js) => {
      cache.set(extensionId, { js, sourceMtimeMs });
      return js;
    });
    this.#editorBundleInflight.set(extensionId, buildPromise);
    try {
      return await buildPromise;
    } finally {
      this.#editorBundleInflight.delete(extensionId);
    }
  }

  async #buildEditorModule(extensionId: string, entrypoint: string): Promise<string> {
    const built = await buildEditorBundleInSubprocess(
      extensionId,
      entrypoint,
      this.#bundleTimeoutMs,
    );
    if (!built.ok) {
      throw new Error(`Bun.build failed for ${extensionId} (${entrypoint}): ${built.error}`);
    }
    const { js, css: cssParts } = built;
    // Replace any prior style tag for this extension so stale CSS cannot linger
    // across remounts / re-imports of editor.js.
    return cssParts.length === 0
      ? js
      : `;(function(){var id=${JSON.stringify(extensionId)};` +
          `document.querySelectorAll('style[data-tome-ext="'+id+'"]').forEach(function(n){n.remove();});` +
          `var s=document.createElement("style");s.setAttribute("data-tome-ext",id);` +
          `s.textContent=${JSON.stringify(cssParts.join("\n"))};document.head.appendChild(s);})();\n${js}`;
  }

  async prepareEditorBody(nodeId: string, body: string): Promise<string> {
    await this.ensureLoaded();
    const workspace = loadWorkspaceFromContent(this.#contentPath);
    const scale = spatialGraphNodeDimensionScale(workspace);
    const schemaDiagram = schemaDiagramPageBlockServices(workspace);
    return prepareEditorBodyWithPageBlocks(
      body,
      nodeId,
      this.#contentPath,
      this.#htmlHost,
      this.#manifest.components,
      this.#getGraphQueryServices?.(),
      this.#getSchemaQueryServices?.(),
      this.#getExecuteImpServices?.(),
      this.#getCorpusQueryServices?.(),
      scale ? { nodeDimensionScale: scale } : undefined,
      schemaDiagram,
    );
  }

  async renderPageBlockHtml(
    nodeId: string,
    blockType: string,
    data: unknown,
  ): Promise<string> {
    await this.ensureLoaded();
    const workspace = loadWorkspaceFromContent(this.#contentPath);
    const scale = spatialGraphNodeDimensionScale(workspace);
    const schemaDiagram = schemaDiagramPageBlockServices(workspace);
    return renderPageBlockHtmlForEditor(
      nodeId,
      this.#contentPath,
      this.#htmlHost,
      this.#manifest.components,
      { blockType, contentType: PAGE_BLOCK_CONTENT_TYPE_JSON, data },
      this.#getGraphQueryServices?.(),
      this.#getSchemaQueryServices?.(),
      this.#getExecuteImpServices?.(),
      this.#getCorpusQueryServices?.(),
      scale ? { nodeDimensionScale: scale } : undefined,
      schemaDiagram,
    );
  }
}

/** The dormant status reported for a set of load failures. */
export function dormantStatusFor(failures: ExtensionLoadFailure[]): DormantStatus {
  const ids = [...new Set(failures.map((f) => f.extensionId))];
  return {
    reason: "extensions",
    message:
      `${ids.length === 1 ? "An extension" : `${ids.length} extensions`} failed to load (${ids.join(", ")}). ` +
      "Fix the configuration or environment; extensions reload when extensions.json changes, " +
      "or restart the server.",
    failures,
  };
}

async function closeSearchers(searchers: Iterable<TomeSearch>): Promise<void> {
  for (const search of searchers) {
    try {
      await search.close?.();
    } catch (err: unknown) {
      console.error("[tome-extensions] closing a searcher failed:", err);
    }
  }
}
