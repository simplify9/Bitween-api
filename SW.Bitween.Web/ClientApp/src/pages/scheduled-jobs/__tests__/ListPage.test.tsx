import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";
import { empty, none } from "../../../__tests__/support/listPage";

/** ScheduledJobRow in SW.Bitween.Sdk/Model/ScheduledJob.cs. */
const job = (id: number, name: string, routes: { id: number; name: string | null; subscriptionName: string }[]) => ({
  id,
  name,
  documentId: 3,
  receiverId: "NativeSftpReceiver",
  receiverVersion: null,
  receiverProperties: [],
  dataSourceId: null,
  schedules: [],
  inactive: false,
  whenNoRoute: "Leave",
  receiveOn: null,
  isRunning: false,
  consecutiveFailures: 0,
  lastException: null,
  routes: routes.map((r) => ({
    ...r,
    subscriptionId: r.id + 100,
    namePattern: null,
    matchExpression: null,
    partnerId: null,
    partnerName: null,
    fallback: false,
    inactive: false,
  })),
});

describe("the scheduled jobs list", () => {
  it("lists the jobs with their routes, and searches their names and their routes'", async () => {
    const { user } = renderApp("/scheduled-jobs", {
      handlers: [
        http.get(apiPath("/scheduledjobs"), () =>
          HttpResponse.json([
            job(7, "Nightly stock pull", [{ id: 1, name: null, subscriptionName: "Stock to ERP" }]),
            job(8, "Aramex SFTP pickup", [
              { id: 2, name: "Shipments", subscriptionName: "Save to ERP" },
              { id: 3, name: null, subscriptionName: "Returns system" },
            ]),
          ]),
        ),
        ...empty("/documents", "/partners", "/subscriptions"),
        ...none("/subscriptions/lastruns", "/subscriptions/schedulehealth"),
      ],
    });

    const aramex = await screen.findByRole("row", { name: /Aramex SFTP pickup/ });
    expect(aramex).toHaveTextContent("Shipments and 1 more");
    expect(aramex).toHaveTextContent("SFTP folder");

    // A route's subscription finds the job it is on.
    await user.type(screen.getByRole("searchbox"), "returns");
    await expect.poll(() => screen.queryByRole("row", { name: /Nightly stock pull/ })).toBeNull();
    expect(screen.getByRole("row", { name: /Aramex SFTP pickup/ })).toBeVisible();
  });
});
