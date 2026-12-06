import { describe, expect, test } from "bun:test";
import {
  createApiHandler,
  createHttpClient,
  isServerDormantError,
  ServerDormantError,
  UserSettingsStore,
  waitForApi,
} from "../src/index";
import type { CacheSyncPublicStatus, DormantStatus } from "tome-service-interfaces";
import type { TomeGraphServices } from "tome-graph-interfaces";
import type { AuthenticationProvider } from "tome-interfaces/authentication";

function stubServices(): TomeGraphServices {
  return {
    getHomeId: () => "AAAAAAAAAAAAAAAAAAAAAAAAAA",
    listCorpora: () => [],
    getWorkspace: () => {
      throw new Error("not used");
    },
  } as unknown as TomeGraphServices;
}

function dormantFor(stage: DormantStatus["failures"][number]["stage"]): DormantStatus {
  return {
    reason: "extensions",
    message: "An extension failed to load (broken).",
    failures: [{ extensionId: "broken", stage, message: "boom" }],
  };
}

const settings = () => new UserSettingsStore("/tmp/tome-http-dormant-gate-settings.json");

const provider = {
  beginLogin: () => new Response("login", { status: 302 }),
  handleCallback: () => new Response("callback", { status: 200 }),
} as unknown as AuthenticationProvider;

describe("createApiHandler dormant gate", () => {
  test("health reports dormant; gated routes return 503 dormant; exempt routes answer", async () => {
    let dormant: DormantStatus | null = dormantFor("import");
    const handler = createApiHandler(stubServices(), settings(), {
      getDormantStatus: () => dormant,
    });

    const health = (await (await handler(new Request("http://127.0.0.1/api/health"))).json()) as Record<
      string,
      unknown
    >;
    expect(health.ready).toBe(false);
    expect(health.syncing).toBe(false);
    expect(health.dormant).toEqual(dormant);

    const home = await handler(new Request("http://127.0.0.1/api/home"));
    expect(home.status).toBe(503);
    expect(await home.json()).toEqual({ error: "dormant", dormant });

    const me = await handler(new Request("http://127.0.0.1/api/me"));
    expect(me.status).toBe(200);

    dormant = null;
    const operating = (await (await handler(new Request("http://127.0.0.1/api/health"))).json()) as Record<
      string,
      unknown
    >;
    expect(operating.ready).toBe(true);
    expect("dormant" in operating).toBe(false);
    expect((await handler(new Request("http://127.0.0.1/api/home"))).status).toBe(200);
    handler.close();
  });

  test("cache sync is reported before dormant mode", async () => {
    const sync: CacheSyncPublicStatus = { ready: false, syncing: true, phase: "reconcile", progress: 0.1 };
    const handler = createApiHandler(stubServices(), settings(), {
      getCacheSyncStatus: () => sync,
      getDormantStatus: () => dormantFor("import"),
    });
    const home = await handler(new Request("http://127.0.0.1/api/home"));
    expect(home.status).toBe(503);
    expect(((await home.json()) as { error: string }).error).toBe("cache_syncing");
    handler.close();
  });

  test("sign-in returns 503 dormant only when authentication is what failed", async () => {
    let dormant = dormantFor("import");
    const handler = createApiHandler(stubServices(), settings(), {
      getDormantStatus: () => dormant,
      getAuthenticationProvider: () => provider,
    });
    expect((await handler(new Request("http://127.0.0.1/api/auth/login"))).status).toBe(302);

    dormant = dormantFor("authentication");
    const login = await handler(new Request("http://127.0.0.1/api/auth/login"));
    expect(login.status).toBe(503);
    expect(((await login.json()) as { error: string }).error).toBe("dormant");
    const callback = await handler(new Request("http://127.0.0.1/api/auth/callback"));
    expect(callback.status).toBe(503);
    handler.close();
  });
});

describe("HTTP client dormant mode", () => {
  test("a 503 dormant body becomes ServerDormantError; waitForApi stops at once", async () => {
    const dormant = dormantFor("editor_bundle");
    const originalFetch = globalThis.fetch;
    let healthCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/api/health")) {
        healthCalls += 1;
        return Response.json({ ok: true, ready: false, syncing: false, dormant });
      }
      return Response.json({ error: "dormant", dormant }, { status: 503 });
    }) as unknown as typeof fetch;
    try {
      const client = createHttpClient("http://127.0.0.1:3847");
      const err = await client.listCorpora().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ServerDormantError);
      expect(isServerDormantError(err) && err.dormant).toEqual(dormant);
      expect((await client.getHealth()).dormant).toEqual(dormant);
      expect(await waitForApi("http://127.0.0.1:3847", 10)).toBe(false);
      expect(healthCalls).toBe(2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
