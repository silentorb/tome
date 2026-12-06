import type { Graph } from "imp-core-types";
import { assertImpFileSections, impFileGraph, parseImpFile } from "imp-file";
import {
  composeSyncProgressReporters,
  createCacheSyncStatusTracker,
  createConsoleSyncProgressReporter,
} from "tome-db/content";
import { openDataStoreSession } from "tome-db/sync-session";
import {
  contentHasAuthorizationModelType,
  discoverAuthorizationModelInstanceIds,
} from "tome-flatfile";
import { InMemorySessionStore, sessionCookieHeader } from "tome-http";
import { createCanEditNodesEvaluator } from "./authorization/can-edit-nodes-policy";
import { AuthorizationRegistry } from "./authorization/registry";
import { openTomeGraphServicesDeferred } from "./graph-services";
import type { CacheSyncPublicStatus } from "tome-service-interfaces";
import { createAccountNodeValidator } from "./identity/account-validation";
import {
  contentHasIdpBindingType,
  createResolveAccountFromIdpClaim,
} from "./identity/idp-binding-resolve";
import {
  DEFAULT_USER_CORPUS_ID,
  loadServerConfig,
  normalizeServerConfig,
  resolveServerConfigPath,
  startConfiguredServices,
} from "./load-services";
import { resolveContentPath, resolveDbPath } from "./paths";

export async function startTomeServer(options?: {
  dbPath?: string;
  contentPath?: string;
  configPath?: string;
}) {
  const contentPath = options?.contentPath ?? resolveContentPath();
  const dbPath = options?.dbPath ?? resolveDbPath();
  const configPath = options?.configPath ?? resolveServerConfigPath();
  const rawConfig = loadServerConfig(configPath);
  const config = normalizeServerConfig(rawConfig);

  console.log(`[tome-server] content=${contentPath}`);
  console.log(`[tome-server] db=${dbPath}`);
  console.log(`[tome-server] config=${configPath}`);
  console.log(
    `[tome-server] dataStores=${Object.keys(config.dataStores).join(",")}`,
  );

  // Inject default paths / URIs into store options when omitted.
  const dataStores = { ...config.dataStores };
  const postgresUri = process.env.POSTGRES_URI?.trim();
  for (const [id, entry] of Object.entries(dataStores)) {
    if (entry.module.includes("flatfile")) {
      const opts =
        entry.options && typeof entry.options === "object"
          ? { ...(entry.options as Record<string, unknown>) }
          : {};
      if (typeof opts.contentPath !== "string" || !String(opts.contentPath).trim()) {
        opts.contentPath = contentPath;
        dataStores[id] = { ...entry, options: opts };
      }
    }
    if (entry.module.includes("sqlite") || entry.module.includes("search-sqlite")) {
      const opts =
        entry.options && typeof entry.options === "object"
          ? { ...(entry.options as Record<string, unknown>) }
          : {};
      if (typeof opts.dbPath !== "string" || !String(opts.dbPath).trim()) {
        if (entry.module.includes("search-sqlite")) {
          opts.dbPath = `${dbPath.replace(/\.sqlite$/, "")}-fts.sqlite`;
        } else {
          opts.dbPath = dbPath;
        }
        dataStores[id] = { ...entry, options: opts };
      }
    }
    if (
      entry.module.includes("tome-postgres") ||
      entry.export.includes("Postgres")
    ) {
      const opts =
        entry.options && typeof entry.options === "object"
          ? { ...(entry.options as Record<string, unknown>) }
          : {};
      const hasUri =
        (typeof opts.connectionString === "string" && opts.connectionString.trim()) ||
        (typeof opts.uri === "string" && opts.uri.trim());
      if (!hasUri && postgresUri) {
        opts.connectionString = postgresUri;
        dataStores[id] = { ...entry, options: opts };
      }
    }
  }

  const syncStatus = createCacheSyncStatusTracker();
  const progress = composeSyncProgressReporters(
    createConsoleSyncProgressReporter(),
    syncStatus.report,
  );

  const syncGraph = syncGraphFromConfig(config.sync.graph);

  console.log(
    "[tome-server] opening graph services (HTTP will listen during cache sync)…",
  );

  const session = await openDataStoreSession({
    dataStores,
    syncGraph,
    queryStoreId: config.sync.queryStoreId,
    defaultContentPath: contentPath,
    defaultDbPath: dbPath,
    progress,
    deferReady: true,
  });

  const corpora = session.writeContext.graphStore.listCorpora();
  console.log(
    `[tome-server] corpora=${corpora.map((c) => `${c.id}:${c.access}`).join(",")}`,
  );

  const searchBackends = new Map<string, unknown>(session.searchBackends);

  const sessionStore = new InMemorySessionStore();
  const flatfileStore = session.writeContext.store;
  const hasUserCorpus = corpora.some((c) => c.id === DEFAULT_USER_CORPUS_ID);
  const userCorpusContentDir =
    corpora.find((c) => c.id === DEFAULT_USER_CORPUS_ID)?.contentDir ?? null;
  const validateAccountNodeId = hasUserCorpus
    ? createAccountNodeValidator(session.writeContext.cache)
    : undefined;
  const resolveAccountNodeId =
    hasUserCorpus &&
    userCorpusContentDir &&
    contentHasIdpBindingType(userCorpusContentDir)
      ? createResolveAccountFromIdpClaim({
          queryAll: (sql, ...params) => session.writeContext.cache.queryAll(sql, ...params),
        })
      : undefined;
  const evaluateModification =
    config.authorization.implementationId === "authorization-model" && hasUserCorpus
      ? createCanEditNodesEvaluator({
          queryAll: (sql, ...params) => session.writeContext.cache.queryAll(sql, ...params),
        })
      : undefined;
  const authorizationRegistry = new AuthorizationRegistry({
    listContentDirs: () =>
      flatfileStore
        ? flatfileStore.listCorpora().map((c) => c.contentDir)
        : corpora.map((c) => c.contentDir),
    discoverAuthorizationModelInstanceIds,
    contentHasAuthorizationModelType,
    evaluateModification,
  });
  authorizationRegistry.resetAndApplyBuiltIns(config.authorization);

  // Until the first extension load settles (operating or dormant), the server isn't
  // ready even when the cache is: report it as a startup phase, not as ready.
  let extensionsSettled = false;
  const deferred = await openTomeGraphServicesDeferred(
    flatfileStore
      ? { store: flatfileStore, cache: session.writeContext.cache }
      : { cache: session.writeContext.cache },
    {
      progress,
      writeContext: session.writeContext,
      skipStoreSyncSubscribe: true,
      searchBackends,
      authenticationHooks: {
        createSession: async (input) => {
          if (
            validateAccountNodeId &&
            !(await validateAccountNodeId(input.accountNodeId))
          ) {
            throw new Error("unknown_account");
          }
          return sessionStore.create(input);
        },
        sessionCookieHeader,
        resolveAccountNodeId,
      },
      authorization: {
        registry: authorizationRegistry,
        builtIns: config.authorization,
      },
    },
  );

  const started = await startConfiguredServices(deferred.services, rawConfig, {
    getCacheSyncStatus: () => startupStatus(syncStatus.getStatus(), extensionsSettled),
    getDormantStatus: () => deferred.getDormantStatus(),
    cacheDbPath: dbPath,
    sessionStore,
    getAuthenticationProvider: () => deferred.getAuthenticationProvider(),
    getAuthorizer: () => authorizationRegistry.getAuthorizer(),
    validateAccountNodeId,
  });

  const graphStartedAt = performance.now();
  if (session.writeContext.sync) {
    console.log("[tome-server] cache sync starting…");
    await session.writeContext.sync.ensureReady();
    if (session.wire) {
      await session.wire.runInitialFull();
      await session.wire.recordGitWatchBaselines();
    }
  } else {
    console.log("[tome-server] SoT-only session (no CacheSync)…");
  }
  await deferred.extensionsReady;
  extensionsSettled = true;
  syncStatus.markReady();
  // Observers already installed by SyncGraphWire — do not subscribeStoreToCacheSync again.
  deferred.startWatching();
  console.log(
    `[tome-server] graph ready (${Math.round(performance.now() - graphStartedAt)}ms)`,
  );

  return {
    graph: deferred.services,
    services: started.modules,
    session,
    async stop() {
      await started.stop();
      session.dispose();
    },
  };
}

/** `sync.graph` is a topology-only Imp file (nodes and edges); absent means no sync wiring. */
function syncGraphFromConfig(value: unknown): Graph | undefined {
  if (value === undefined || value === null) return undefined;
  const file = parseImpFile(value);
  assertImpFileSections(file, ["nodes", "edges"]);
  return impFileGraph(file);
}

/** Startup readiness: cache sync status, held at `load_extensions` until extensions settle. */
export function startupStatus(
  status: CacheSyncPublicStatus,
  extensionsSettled: boolean,
): CacheSyncPublicStatus {
  if (!status.ready || extensionsSettled) return status;
  return {
    ready: false,
    syncing: true,
    phase: "load_extensions",
    message: "loading extensions…",
  };
}
