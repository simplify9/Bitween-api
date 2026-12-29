import { waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

describe("an aggregation or response address with another type's id", () => {
  it.each(["/aggregations/1", "/response-subscriptions/1"])("%s goes to the subscription's own page", async (path) => {
    const rows = { result: [{ id: 1, name: "Orders in", type: "Internal", documentId: 3 }], totalCount: 1 };
    const none = { result: [], totalCount: 0 };
    const { router } = renderApp(path, {
      handlers: [
        http.get(apiPath("/subscriptions"), () => HttpResponse.json(rows)),
        http.get(apiPath("/subscriptions/1"), () => new HttpResponse(null, { status: 404 })),
        http.get(apiPath("/documents"), () => HttpResponse.json(none)),
        http.get(apiPath("/documents/3"), () => new HttpResponse(null, { status: 404 })),
        http.get(apiPath("/partners"), () => HttpResponse.json(none)),
        http.get(apiPath("/apigateways"), () => HttpResponse.json(none)),
        http.get(apiPath("/busgateways"), () => HttpResponse.json(none)),
        http.get(apiPath("/xchanges"), () => HttpResponse.json(none)),
        http.get(apiPath("/workgroups"), () => HttpResponse.json(none)),
        http.get(apiPath("/retrypolicies"), () => HttpResponse.json(none)),
        http.get(apiPath("/globaladaptervaluessets"), () => HttpResponse.json(none)),
        http.get(apiPath("/adapters/Catalog"), () => HttpResponse.json([])),
        http.get(apiPath("/connections"), () => HttpResponse.json(none)),
      ],
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/subscriptions/1"), { timeout: 5000 });
  });
});
