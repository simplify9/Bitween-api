import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse, type JsonBodyType } from "msw";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { apiPath } from "../../../__tests__/support/renderApp";
import { server } from "../../../__tests__/support/server";
import { AdapterConfig } from "../AdapterConfig";
import { sourceDocument, type SourceDocument } from "../sourceValues";

const json = (path: string, body: JsonBodyType) => http.get(apiPath(path), () => HttpResponse.json(body));

/** GET /adapters/Catalog: one handler with one required setting. */
const handlerCatalog = json("/adapters/Catalog", [
  {
    key: "NativeHttpHandler",
    native: true,
    versions: [],
    startupValues: { Url: { optional: false, default: null, private: false, description: null } },
  },
]);

const show = (url: string, sourceValues?: SourceDocument | null) => {
  server.use(
    handlerCatalog,
    json("/globaladaptervaluessets", { result: [], totalCount: 0 }),
    json("/partners", { result: [], totalCount: 0 }),
    json("/connections", { result: [], totalCount: 0 }),
  );
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AdapterConfig
        kind="handler"
        adapterId="NativeHttpHandler"
        properties={{ Url: url }}
        onChange={() => {}}
        disabled={false}
        sourceValues={sourceValues}
      />
    </QueryClientProvider>,
  );
};

/** One feeder whose last document had an order number and nothing else. */
const fedBySendOrders = sourceDocument(true, [
  { id: 1, name: "Send orders", xchangeId: "x1", paths: [{ path: "order.number", example: "SO-1001" }] },
]);

/**
 * A response subscription's handler can read the original document as `{{source.PATH}}`. The
 * paths are offered from the last document each feeder received, with its values shown as
 * examples, and one it lacked is a warning, not a refusal: documents vary.
 */
describe("AdapterConfig source values", () => {
  it("offers the paths the last document had, shown as examples, and warns about one it didn't", async () => {
    show("http://host/{{source.order.number}}/{{source.order.warehouse}}", fedBySendOrders);

    // The value the last document had is shown as an example, not as the value.
    expect(await screen.findByText("SO-1001")).toBeInTheDocument();
    expect(screen.getByText(/each exchange reads its own/)).toBeInTheDocument();
    expect(screen.getByText(/Not in the last document "Send orders" received/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Insert a reference into Url" }));
    expect(screen.getByText("Original document")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /source\.order\.number/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /source\.order\.warehouse/ })).not.toBeInTheDocument();
  });

  it("checks nothing while nothing feeds it yet", async () => {
    show("http://host/{{source.order.warehouse}}", sourceDocument(false, []));

    expect(await screen.findByText(/nothing feeds this yet/)).toBeInTheDocument();
    expect(screen.queryByText(/Not in the last document/)).not.toBeInTheDocument();
  });

  it("checks nothing while what feeds it hasn't run yet", async () => {
    show("http://host/{{source.order.warehouse}}", sourceDocument(true, []));

    expect(await screen.findByText(/nothing has run yet/)).toBeInTheDocument();
    expect(screen.queryByText(/Not in the last document/)).not.toBeInTheDocument();
  });

  it("says nothing about the token on any other subscription, which is never handed source values", async () => {
    show("http://host/{{source.order.number}}");

    expect(await screen.findByDisplayValue("http://host/{{source.order.number}}")).toBeInTheDocument();
    expect(screen.queryByText(/original document/i)).not.toBeInTheDocument();
  });
});

/**
 * The hint under a field says what its references resolve to. The server looks set ids, keys and
 * partner properties up ignoring case, so a token spelled differently still resolves - and the
 * hint has to agree, or it reports a working reference as broken.
 */
describe("AdapterConfig reference hints", () => {
  it("resolves a reference spelled in another case, as the server does", async () => {
    server.use(
      handlerCatalog,
      json("/globaladaptervaluessets", {
        result: [{ id: "zz-usedby", name: "zz", values: { host: "api.example.test" }, secretProperties: [] }],
        totalCount: 1,
      }),
      json("/partners", { result: [{ id: 7, name: "Acme", propertyKeys: ["apiKey"] }], totalCount: 1 }),
      json("/connections", { result: [], totalCount: 0 }),
    );
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <AdapterConfig
            kind="handler"
            adapterId="NativeHttpHandler"
            properties={{ Url: "https://{{GLOBALS.ZZ-USEDBY.Host}}/orders?key={{partner.APIKEY}}" }}
            onChange={() => {}}
            disabled={false}
          />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("api.example.test")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "{{GLOBALS.ZZ-USEDBY.Host}}" })).toHaveAttribute("href", "/global-values/zz-usedby");
    expect(screen.queryByText(/not found/)).not.toBeInTheDocument();
    expect(screen.getByText("defined by 1 of 1 partner")).toBeInTheDocument();
  });
});

/** An HTTP-like handler: one required setting and a spread of optional ones, one with long help. */
const busyCatalog = json("/adapters/Catalog", [
  {
    key: "NativeHttpHandler",
    native: true,
    versions: [],
    startupValues: {
      Url: { optional: false, default: null, private: false, description: null },
      Verb: { optional: true, default: "post", private: false, description: null },
      ContentType: { optional: true, default: "application/json", private: false, description: null },
      Headers: { optional: true, default: null, private: true, description: null },
      ApiKey: { optional: true, default: null, private: true, description: null },
      LoginBody: {
        optional: true,
        default: null,
        private: false,
        description:
          "The body posted to the login URL to get a token. It can reference partner properties and global values, and is sent as JSON unless the content type says otherwise. Leave it empty when the API takes a key instead.",
      },
      TimeoutSeconds: { optional: true, default: "100", private: false, description: null },
    },
  },
]);

const showBusy = (properties: Record<string, string>) => {
  server.use(
    busyCatalog,
    json("/globaladaptervaluessets", { result: [], totalCount: 0 }),
    json("/partners", { result: [], totalCount: 0 }),
    json("/connections", { result: [], totalCount: 0 }),
  );
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AdapterConfig
        kind="handler"
        adapterId="NativeHttpHandler"
        properties={properties}
        onChange={() => {}}
        disabled={false}
      />
    </QueryClientProvider>,
  );
};

describe("AdapterConfig settings layout", () => {
  it("labels settings in words, keeps the key beside them, and folds optional ones into closed sections", async () => {
    showBusy({ Url: "https://host/orders" });

    // Required, always on screen, humanised, with its key kept quietly beside it.
    expect(await screen.findByLabelText("URL *")).toHaveValue("https://host/orders");
    expect(screen.getByText("Url")).toBeInTheDocument();

    // Nothing optional is set, so every section is closed and says so.
    const request = screen.getByRole("button", { name: /^Request/ });
    expect(request).toHaveAttribute("aria-expanded", "false");
    expect(request).toHaveTextContent("none set");
    expect(screen.getByRole("button", { name: /^Authentication/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /^Advanced/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Content type")).not.toBeInTheDocument();

    await userEvent.click(request);
    expect(screen.getByLabelText("Content type")).toBeInTheDocument();
    expect(screen.getByText("ContentType")).toBeInTheDocument();
  });

  it("opens a section that has a value, and names what is set in one that stays closed", async () => {
    showBusy({ Url: "https://host", Verb: "put", ContentType: "application/xml", ApiKey: "__private__" });

    expect(await screen.findByRole("button", { name: /^Request/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Verb")).toHaveValue("put");
    const auth = screen.getByRole("button", { name: /^Authentication/ });
    expect(auth).toHaveAttribute("aria-expanded", "true");

    // Closed again by hand: the header now carries the summary, with the secret named, not shown.
    await userEvent.click(auth);
    expect(auth).toHaveTextContent("API key set");
    await userEvent.click(screen.getByRole("button", { name: /^Request/ }));
    expect(screen.getByRole("button", { name: /^Request/ })).toHaveTextContent("put, application/xml");
  });

  it("clamps long help to a couple of lines with a way to read the rest", async () => {
    showBusy({ Url: "https://host" });
    await userEvent.click(await screen.findByRole("button", { name: /^Authentication/ }));

    const more = screen.getByRole("button", { name: "more" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(more);
    expect(screen.getByRole("button", { name: "less" })).toHaveAttribute("aria-expanded", "true");
  });
});

/** Two connections: one connected, one that needs approving again. */
const connections = json("/connections", {
  result: [
    { id: 5, name: "quickbooks", status: "Connected", reference: "{{connections.quickbooks.accessToken}}" },
    { id: 6, name: "salesforce", status: "NeedsAuthorizing", reference: "{{connections.salesforce.accessToken}}" },
  ],
  totalCount: 2,
});

const showWithConnections = (
  properties: Record<string, string>,
  onChange: (adapterId: string | null, p: Record<string, string>) => void = () => {},
  connectionList = connections,
) => {
  server.use(
    busyCatalog,
    json("/globaladaptervaluessets", { result: [], totalCount: 0 }),
    json("/partners", { result: [], totalCount: 0 }),
    connectionList,
  );
  return render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AdapterConfig kind="handler" adapterId="NativeHttpHandler" properties={properties} onChange={onChange} disabled={false} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
};

/**
 * A setting signs in through a connection by naming it. The `{ }` menu offers every connection, the
 * hint under the field says whether the one named works, and a secret setting that holds nothing but
 * the reference shows it: it says where the token comes from, which is no secret.
 */
describe("AdapterConfig connections", () => {
  it("offers each connection's token and header in the { } menu, and inserts the one picked", async () => {
    const changes: Record<string, string>[] = [];
    showWithConnections({ Url: "" }, (_, p) => changes.push(p));

    await userEvent.click(await screen.findByRole("button", { name: "Insert a reference into Url" }));
    expect(screen.getByText("Connections")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /connections\.salesforce\.authorization/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /connections\.quickbooks\.accessToken/ }));

    expect(changes.at(-1)?.Url).toBe("{{connections.quickbooks.accessToken}}");
  });

  it("says under the field whether the connection works, doesn't exist, or is asked for what it doesn't have", async () => {
    showWithConnections({
      Url: "https://host/{{connections.quickbooks.accessToken}}/{{connections.Salesforce.authorization}}/{{connections.nowhere.accessToken}}/{{connections.quickbooks.token}}/{{connections.quickbooks.access_token}}",
    });

    expect(await screen.findByRole("link", { name: "quickbooks" })).toHaveAttribute("href", "/connections/5");
    expect(screen.getByText("connected")).toBeInTheDocument();
    // Named in another case, as the server resolves it.
    expect(screen.getByRole("link", { name: "salesforce" })).toHaveAttribute("href", "/connections/6");
    expect(screen.getByText("needs authorizing")).toBeInTheDocument();
    expect(screen.getByText(/no connection named nowhere/)).toBeInTheDocument();
    // .token, and a typo the server refuses on save too.
    expect(screen.getAllByText(/use \.accessToken or \.authorization/)).toHaveLength(2);
  });

  it("doesn't call a connection missing when the list can't be seen", async () => {
    const refused = http.get(apiPath("/connections"), () => HttpResponse.json({ SWUnauthorizedException: ["No."] }, { status: 403 }));
    showWithConnections({ Url: "https://host/{{connections.quickbooks.accessToken}}" }, () => {}, refused);

    expect(await screen.findByText("status not shown")).toBeInTheDocument();
    expect(screen.queryByText(/no connection named/)).not.toBeInTheDocument();
  });

  it("shows a secret setting that only names a connection, and hides one that holds more", async () => {
    showWithConnections({
      Url: "https://host",
      ApiKey: "{{connections.quickbooks.accessToken}}",
      Headers: "Authorization:{{connections.quickbooks.authorization}}",
    });

    expect(await screen.findByDisplayValue("{{connections.quickbooks.accessToken}}")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Authorization:{{connections.quickbooks.authorization}}")).not.toBeInTheDocument();
  });
});

/** The server drops a stored secret when where it is sent changes; the form has to say so first. */
it("asks for a stored secret again once the address changes", async () => {
  server.use(
    json("/adapters/Catalog", [
      {
        key: "NativeHttpHandler",
        native: true,
        versions: [],
        startupValues: {
          Url: { optional: false, default: null, private: false, description: null },
          LoginPassword: { optional: false, default: null, private: true, description: null },
        },
      },
    ]),
    json("/globaladaptervaluessets", { result: [], totalCount: 0 }),
    json("/partners", { result: [], totalCount: 0 }),
    json("/connections", { result: [], totalCount: 0 }),
  );
  const stored: Record<string, string> = { Url: "http://a", LoginPassword: "__private__" };
  const Form = ({ changed = stored }) => {
    const [properties, setProperties] = useState<Record<string, string>>(changed);
    return (
      <AdapterConfig
        saved={stored}
        kind="handler"
        adapterId="NativeHttpHandler"
        properties={properties}
        onChange={(_, p) => setProperties(p)}
        disabled={false}
      />
    );
  };
  const form = (changed?: Record<string, string>) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Form changed={changed} />
    </QueryClientProvider>
  );
  // Opened again with the change already made, on another stage and back, it still says so.
  const { unmount } = render(form({ ...stored, Url: "http://b" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Enter LoginPassword again.");
  unmount();

  render(form());
  const url = await screen.findByRole("textbox", { name: /Url/i });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await userEvent.type(url, "b");
  expect(screen.getByRole("alert")).toHaveTextContent("Url changed, so stored secrets aren't kept. Enter LoginPassword again.");

  await userEvent.click(screen.getByRole("button", { name: "Replace" }));
  await userEvent.type(screen.getByRole("textbox", { name: /password/i }), "new");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
