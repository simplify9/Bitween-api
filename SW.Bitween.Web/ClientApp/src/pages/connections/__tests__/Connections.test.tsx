import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiPath, renderApp } from "../../../__tests__/support/renderApp";

const connection = (over: Record<string, unknown> = {}) => ({
  id: 4,
  name: "salesforce",
  grant: "AuthorizationCode",
  authorizeUrl: "https://login.test/authorize",
  tokenUrl: "https://login.test/token",
  clientId: "bitween",
  clientSecret: "__private__",
  scopes: "api refresh_token",
  authorizeParameters: null,
  tokenAuth: "post",
  username: null,
  password: null,
  status: "NeedsAuthorizing",
  lastError: null,
  accessTokenExpiresOn: null,
  hasRefreshToken: false,
  authorizedBy: null,
  authorizedOn: null,
  reference: "{{connections.salesforce.accessToken}}",
  ...over,
});

const noHistory = http.get(apiPath("/audit"), () => HttpResponse.json({ result: [], totalCount: 0 }));
const redirect = http.get(apiPath("/connections/redirecturi"), () =>
  HttpResponse.json({ redirectUri: "https://bitween.test/oauth-callback" }),
);

describe("connections", () => {
  const assign = vi.fn();
  const original = window.location;
  afterEach(() => {
    Object.defineProperty(window, "location", { configurable: true, value: original });
    assign.mockReset();
  });
  const stubLocation = () =>
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, assign } });

  it("lists each connection with its status and the reference settings write", async () => {
    renderApp("/connections", {
      handlers: [
        http.get(apiPath("/connections"), () =>
          HttpResponse.json({ result: [connection(), connection({ id: 5, name: "servicenow", grant: "ClientCredentials", status: "Connected", reference: "{{connections.servicenow.accessToken}}" })], totalCount: 2 }),
        ),
      ],
    });
    expect(await screen.findByText("salesforce")).toBeVisible();
    expect(screen.getByText("Needs authorizing")).toBeVisible();
    expect(screen.getByText("Connected")).toBeVisible();
    expect(screen.getByText("{{connections.servicenow.accessToken}}")).toBeVisible();
  });

  it("lists how many settings use each connection and when its token runs out", async () => {
    const inAnHour = new Date(Date.now() + 59 * 60_000).toISOString();
    renderApp("/connections", {
      handlers: [
        http.get(apiPath("/connections"), () =>
          HttpResponse.json({
            result: [
              connection({ status: "Connected", accessTokenExpiresOn: inAnHour, usedByCount: 3 }),
              connection({ id: 5, name: "zoho", accessTokenExpiresOn: "2026-01-01T00:00:00Z", usedByCount: 0 }),
            ],
            totalCount: 2,
          }),
        ),
      ],
    });
    expect(await screen.findByText("in 59m")).toBeVisible();
    expect(screen.getByText("Ran out")).toBeVisible();
    expect(screen.getByText("3")).toBeVisible();
    expect(screen.getByRole("columnheader", { name: "Used by" })).toHaveAttribute("title", expect.stringContaining("refer to it"));
  });

  it("shows the redirect URI to register when someone approves once, and only then", async () => {
    const { user } = renderApp("/connections?new=1", {
      handlers: [http.get(apiPath("/connections"), () => HttpResponse.json({ result: [], totalCount: 0 })), redirect],
    });
    expect(await screen.findByText("https://bitween.test/oauth-callback")).toBeVisible();
    await user.selectOptions(screen.getByLabelText("How it gets tokens"), "ClientCredentials");
    expect(screen.queryByText("https://bitween.test/oauth-callback")).not.toBeInTheDocument();
  });

  it("says how to use it in a setting and what uses it, each linked", async () => {
    renderApp("/connections/4", {
      handlers: [
        http.get(apiPath("/connections/4"), () =>
          HttpResponse.json(
            connection({
              usedBy: [
                { kind: "subscription", id: "17", name: "Orders to CRM" },
                { kind: "notification channel", id: "3", name: "Ops alerts" },
              ],
            }),
          ),
        ),
        noHistory,
        redirect,
      ],
    });
    expect(await screen.findByText("{{connections.salesforce.authorization}}")).toBeVisible();
    expect(screen.getByRole("link", { name: "Orders to CRM" })).toHaveAttribute("href", "/subscriptions/17");
    expect(screen.getByRole("link", { name: "Ops alerts" })).toHaveAttribute("href", "/settings/notification-channels/3");
  });

  it("says what a test did: renewed, and whether the refresh token rotated", async () => {
    const { user } = renderApp("/connections/4", {
      handlers: [
        http.get(apiPath("/connections/4"), () => HttpResponse.json(connection({ status: "Connected", hasRefreshToken: true }))),
        http.post(apiPath("/connections/4/test"), () =>
          HttpResponse.json(
            connection({
              status: "Connected",
              hasRefreshToken: true,
              accessTokenExpiresOn: new Date(Date.now() + 3_600_000).toISOString(),
              test: { renewed: true, refreshTokenRotated: true },
            }),
          ),
        ),
        noHistory,
        redirect,
      ],
    });
    await user.click(await screen.findByRole("button", { name: "Test" }));
    expect(await screen.findByText(/Renewed just now\./)).toBeVisible();
    expect(screen.getByText(/sent a new refresh token/)).toBeVisible();
  });

  it("drops what a test said once the connection is saved, since a save can forget its tokens", async () => {
    const saved: unknown[] = [];
    const { user } = renderApp("/connections/4", {
      handlers: [
        http.get(apiPath("/connections/4"), () => HttpResponse.json(connection({ status: "Connected", hasRefreshToken: true }))),
        http.post(apiPath("/connections/4/test"), () =>
          HttpResponse.json(connection({ status: "Connected", hasRefreshToken: true, test: { renewed: true, refreshTokenRotated: false } })),
        ),
        http.post(apiPath("/connections/4"), async ({ request }) => {
          saved.push(await request.json());
          return HttpResponse.json(connection({ status: "NeedsAuthorizing" }));
        }),
        noHistory,
        redirect,
      ],
    });
    await user.click(await screen.findByRole("button", { name: "Test" }));
    expect(await screen.findByText(/Renewed just now\./)).toBeVisible();

    // Nothing changed, so nothing to save.
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Scopes"), " offline_access");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText(/Renewed just now\./)).not.toBeInTheDocument());
  });

  it("copies the redirect URI without submitting the form around it", async () => {
    const sent: unknown[] = [];
    const { user } = renderApp("/connections?new=1", {
      handlers: [
        http.get(apiPath("/connections"), () => HttpResponse.json({ result: [], totalCount: 0 })),
        http.post(apiPath("/connections"), async ({ request }) => {
          sent.push(await request.json());
          return HttpResponse.json(connection({ id: 9 }));
        }),
        noHistory,
        redirect,
      ],
    });

    await user.type(await screen.findByLabelText("Name"), "salesforce");
    await user.type(screen.getByLabelText("Authorize URL"), "https://login.test/authorize");
    await user.type(screen.getByLabelText("Token URL"), "https://login.test/token");
    await user.type(screen.getByLabelText("Client ID"), "bitween");
    await user.type(screen.getByLabelText("Client secret"), "s3cret");
    await user.click(await screen.findByRole("button", { name: "Copy" }));

    expect(await screen.findByText("Copied")).toBeInTheDocument();
    expect(sent).toHaveLength(0);
  });

  it("creates one with the fields its grant needs", async () => {
    const sent: unknown[] = [];
    const { user, router } = renderApp("/connections?new=1", {
      handlers: [
        http.get(apiPath("/connections"), () => HttpResponse.json({ result: [], totalCount: 0 })),
        http.post(apiPath("/connections"), async ({ request }) => {
          sent.push(await request.json());
          return HttpResponse.json(connection({ id: 9, name: "sn", grant: "ClientCredentials", status: "New" }));
        }),
        http.get(apiPath("/connections/9"), () => HttpResponse.json(connection({ id: 9, name: "sn", grant: "ClientCredentials", status: "New" }))),
        noHistory,
        redirect,
      ],
    });

    await user.type(await screen.findByLabelText("Name"), "sn");
    await user.selectOptions(screen.getByLabelText("How it gets tokens"), "ClientCredentials");
    // Approving once needs the provider's page; client credentials don't.
    expect(screen.queryByLabelText("Authorize URL")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Token URL"), "https://id.test/token");
    await user.type(screen.getByLabelText("Client ID"), "app");
    await user.type(screen.getByLabelText("Client secret"), "s3cret");
    await user.click(screen.getByRole("button", { name: "Create connection" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/connections/9"));
    expect(sent[0]).toMatchObject({ name: "sn", grant: "ClientCredentials", tokenUrl: "https://id.test/token", clientId: "app", clientSecret: "s3cret" });
  });

  it("keeps a saved secret when its field is left empty, and sends the browser to approve", async () => {
    stubLocation();
    const saved: Array<Record<string, unknown>> = [];
    const { user } = renderApp("/connections/4", {
      handlers: [
        http.get(apiPath("/connections/4"), () => HttpResponse.json(connection())),
        http.post(apiPath("/connections/4"), async ({ request }) => {
          saved.push((await request.json()) as Record<string, unknown>);
          return HttpResponse.json(connection());
        }),
        http.post(apiPath("/connections/4/authorize"), () => HttpResponse.json({ url: "https://login.test/authorize?state=x" })),
        noHistory,
        redirect,
      ],
    });

    const secret = await screen.findByLabelText("Client secret");
    expect(secret).toHaveValue("");
    expect(secret).toHaveAttribute("placeholder", "Saved - type to replace it");
    await user.clear(screen.getByLabelText("Scopes"));
    await user.type(screen.getByLabelText("Scopes"), "api");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ scopes: "api", clientSecret: "__private__" });

    await user.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://login.test/authorize?state=x"));
  });

  it("shows why a connection failed", async () => {
    renderApp("/connections/4", {
      handlers: [
        http.get(apiPath("/connections/4"), () => HttpResponse.json(connection({ status: "Error", lastError: "the provider answered 401: invalid_client" }))),
        noHistory,
        redirect,
      ],
    });
    expect(await screen.findByText("the provider answered 401: invalid_client")).toBeVisible();
  });

  it("finishes an approval once and goes back to the connection", async () => {
    const sent: unknown[] = [];
    const { router } = renderApp("/oauth-callback?code=c1&state=s1", {
      handlers: [
        http.post(apiPath("/connections/complete"), async ({ request }) => {
          sent.push(await request.json());
          return HttpResponse.json({ id: 4, name: "salesforce" });
        }),
        http.get(apiPath("/connections/4"), () => HttpResponse.json(connection({ status: "Connected", hasRefreshToken: true }))),
        noHistory,
        redirect,
      ],
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/connections/4"));
    expect(sent).toEqual([{ code: "c1", state: "s1" }]);
    expect(await screen.findByText(/Authorized\. Bitween has a token and a refresh token/)).toBeVisible();
  });

  it("says what the provider refused", async () => {
    renderApp("/oauth-callback?error=access_denied", {});
    expect(await screen.findByText("The provider didn't approve the connection: access_denied")).toBeVisible();
  });

  it("asks before unsaved changes are left", async () => {
    const { user, router } = renderApp("/connections/4", {
      handlers: [http.get(apiPath("/connections/4"), () => HttpResponse.json(connection())), noHistory, redirect],
    });
    await user.type(await screen.findByLabelText("Scopes"), " offline_access");
    void router.navigate("/connections");
    expect(await screen.findByRole("dialog", { name: "Leave without saving?" })).toBeVisible();
  });
});
