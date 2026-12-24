import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";
import { server } from "../../../__tests__/support/server";
import { apiPath } from "../../../__tests__/support/renderApp";
import { dataSourceMethods } from "../dataSources";

it("searches data sources by name, in name order", async () => {
  let asked = "";
  server.use(
    http.get(apiPath("/datasources"), ({ request }) => {
      asked = decodeURIComponent(new URL(request.url).search);
      return HttpResponse.json({ result: [], totalCount: 0 });
    }),
  );

  await dataSourceMethods.searchDataSources({ search: " shop ", offset: 0, limit: 25 });

  expect(asked).toContain("filter=Name:4:shop");
  expect(asked).toContain("sort=Name");
});
