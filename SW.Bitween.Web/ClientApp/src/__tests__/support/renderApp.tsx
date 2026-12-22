import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse, type RequestHandler } from "msw";
import { RouterProvider, createMemoryRouter } from "react-router";
import { setToken } from "../../api/http/request";
import type { AppConfig } from "../../api/http/appConfig";
import { SessionProvider } from "../../auth/SessionContext";
import { routes } from "../../router";
import { server } from "./server";
import { defaultMetrics } from "./metricsFixtures";

/**
 * Every permission key there is, read from the C# catalog rather than copied, so an administrator
 * in these tests holds exactly what a real one would.
 */
export const ALL_PERMISSIONS = [
  // From the project root: under jsdom, import.meta.url is a page URL rather than a file.
  ...readFileSync(resolve(process.cwd(), "../../SW.Bitween.Sdk/Model/Permissions.cs"), "utf8")
    .matchAll(/public const string \w+ = "([a-z-]+\.[a-z-]+)"/g),
].map((m) => m[1]);

/** A path on the API, matched whatever origin the page runs under. */
export const apiPath = (path: string) => `*/api${path}`;

export const ADMIN = { id: 9999, email: "admin@test.local", name: "Test Admin" };

export interface Signed {
  id?: number;
  email?: string;
  name?: string;
  permissions?: string[];
  roles?: { id: number; name: string }[];
  /** Makes them a partner's person, who sees only the partner portal. */
  partner?: { id: number; name: string };
  /** Every partner they work for, their own first; defaults to just `partner`. */
  partners?: { id: number; name: string; roleName: string | null }[];
}

/** The profile the app loads its session from. */
export const profile = (who: Signed = {}) =>
  http.get(apiPath("/accounts/profile"), () =>
    HttpResponse.json({
      id: who.id ?? ADMIN.id,
      email: who.email ?? ADMIN.email,
      name: who.name ?? ADMIN.name,
      role: "Admin",
      disabled: false,
      createdOn: "2026-01-01T00:00:00Z",
      roles: who.roles ?? [{ id: 1, name: "Administrator" }],
      permissions: who.permissions ?? ALL_PERMISSIONS,
      partnerId: who.partner?.id ?? null,
      partnerName: who.partner?.name ?? null,
      partners: who.partners ?? (who.partner ? [{ ...who.partner, roleName: null }] : []),
    }),
  );

/** The pre-sign-in configuration: branding and which sign-in methods exist. */
export const appConfig = (config: AppConfig = {}) =>
  http.get(apiPath("/settings/config"), () => HttpResponse.json(config));

export interface RenderAppOptions {
  /** Who is signed in, or `null` for nobody. Defaults to an administrator. */
  as?: Signed | null;
  config?: AppConfig;
  /** Whatever else the page asks the API for. */
  handlers?: RequestHandler[];
}

/**
 * Mounts the whole app - session, router, data layer - at one URL, against the mock network.
 *
 * The real routes and the real API client run; only the server is fake. So a test here reads like
 * the Playwright spec it replaced, minus the backend and the database that made those slow and
 * dependent on whatever data happened to be lying around.
 */
export function renderApp(path: string, { as = {}, config = {}, handlers = [] }: RenderAppOptions = {}) {
  if (as) setToken("test-token");
  server.use(
    ...handlers,
    appConfig(config),
    ...(as ? [profile(as)] : []),
    // A lookup most subscription screens make and few tests care about: none, unless a test says.
    http.get(apiPath("/subscriptioncategories"), () => HttpResponse.json({ result: [], totalCount: 0 })),
    // A partner's own mappings, which their page lists: none, unless a test says.
    http.get(apiPath("/partners/:id/ownmappings"), () => HttpResponse.json([])),
    // The scheduled jobs, which a partner's page reads for the routes that run as it: none, unless a test says.
    http.get(apiPath("/scheduledjobs"), () => HttpResponse.json([])),
    // A subscription's versions, which its overview lists: none recorded, unless a test says.
    http.get(apiPath("/subscriptions/history"), () => HttpResponse.json([])),
    // A receiver's bookmark, which a receiving subscription's runs show: none, unless a test says.
    http.get(apiPath("/subscriptions/bookmark"), () => HttpResponse.json({ value: null, updatedOn: null })),
    // The registry check, which adapter and subscription pages flag revoked versions from: none set.
    http.get(apiPath("/marketplace/updates"), () =>
      HttpResponse.json({ configured: false, checkedOn: null, error: null, adapters: [] }),
    ),
    // Metrics, which many pages show beside what they are about: none yet, unless a test says.
    ...defaultMetrics(),
    // Whether this Bitween mirrors prod, which list pages ask before offering to bring from it: it doesn't, unless a test says.
    http.get(apiPath("/mirror"), () => HttpResponse.json({ target: false, sourceUrl: null, signIn: null, configured: false })),
    // Which of a list's items prod has too, which a list on a mirror shows: none, unless a test says.
    http.get(apiPath("/mirror/listed"), () => HttpResponse.json({ items: [], testing: null, waiting: [], error: null })),
    // Reads carried on in the background, which the header asks for as the app loads: none, unless a test says.
    http.get(apiPath("/background"), () => HttpResponse.json([])),
    // The subscription page's list of partners with their own mapping; empty unless a test says.
    http.get(apiPath("/subscriptions/:id/partnermappings"), () => HttpResponse.json([])),
    // The count of partner changes waiting for approval, beside the sidebar entry; none unless a test says.
    http.get(apiPath("/partnerchanges/count"), () => HttpResponse.json(0)),
  );

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });

  render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <RouterProvider router={router} />
      </SessionProvider>
    </QueryClientProvider>,
  );

  return { user: userEvent.setup(), router, queryClient };
}
