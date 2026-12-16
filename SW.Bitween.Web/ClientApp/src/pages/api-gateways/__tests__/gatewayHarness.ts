import { screen } from "@testing-library/react";
import { http, HttpResponse, type JsonBodyType, type RequestHandler } from "msw";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

// jsdom has neither, and the canvas the gateway opens on uses both.
Element.prototype.scrollTo ??= () => {};
Element.prototype.scrollIntoView ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const empty = { result: [], totalCount: 0 };

/** RawApiGateway in src/api/http/gateways.ts, the detail as GET /apigateways/{id} answers it. */
export const gateway = (fields: Record<string, JsonBodyType> = {}) => ({
  id: 15,
  name: "Orders",
  urlName: "orders",
  inactive: false,
  partners: [],
  callers: [],
  routes: [],
  authentication: null,
  defaultKeyHeader: "partnerkey",
  defaultSyncAnswers: { errorDetail: "None", longestWaitSeconds: 300 },
  ...fields,
});

/** A caller as the detail lists it. */
export const caller = (partnerId: number, partnerName: string, fields: Record<string, JsonBodyType> = {}) => ({
  partnerId,
  partnerName,
  partnerLoginIdentity: null,
  documentId: 3,
  documentName: "Order",
  syncAnswers: { errorDetail: null, longestWaitSeconds: null },
  answers: null,
  ...fields,
});

/**
 * The gateway page with everything its canvas and panels ask for answered, recording what each save
 * posts to the gateway.
 */
export function openGateway(detail: Record<string, JsonBodyType> = {}, extra: RequestHandler[] = []) {
  const posts: Record<string, unknown>[] = [];
  const rendered = renderApp("/api-gateways/15", {
    handlers: [
      ...extra,
      http.get(apiPath("/apigateways/15"), () => HttpResponse.json(gateway(detail))),
      http.post(apiPath("/apigateways/15"), async ({ request }) => {
        posts.push((await request.json()) as Record<string, unknown>);
        return new HttpResponse(null, { status: 204 });
      }),
      http.get(apiPath("/apigateways/15/rejections"), () =>
        HttpResponse.json({ node: "web-1:12", since: "2026-10-10T08:00:00Z", counts: {}, recent: [] }),
      ),
      ...["/adapters/Catalog", "/datasources/Providers"].map((p) => http.get(apiPath(p), () => HttpResponse.json([]))),
      ...["/subscriptions", "/documents", "/partners", "/busgateways", "/apigateways", "/xchanges", "/audit", "/workgroups", "/retrypolicies"].map(
        (p) => http.get(apiPath(p), () => HttpResponse.json(empty)),
      ),
    ],
  });
  return { ...rendered, posts };
}

/** Opens one of the gateway's own sections. */
export async function openSection(user: ReturnType<typeof renderApp>["user"], name: string) {
  await user.click(await screen.findByRole("tab", { name }, { timeout: 5000 }));
}
