import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { empty } from "../../../__tests__/support/listPage";

describe("the flow page", () => {
  it("opens on an empty instance without asking for anything it can't have", async () => {
    renderApp("/flow", {
      handlers: [
        ...empty("/subscriptions", "/documents", "/apigateways", "/busgateways"),
        http.get(apiPath("/scheduledjobs"), () => HttpResponse.json([])),
      ],
    });
    expect(await screen.findByRole("heading", { level: 1 })).toBeVisible();
  });
});
