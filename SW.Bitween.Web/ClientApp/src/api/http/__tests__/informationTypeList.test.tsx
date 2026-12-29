import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";
import { server } from "../../../__tests__/support/server";
import { apiPath } from "../../../__tests__/support/renderApp";
import { documentMethods, informationTypeLabels } from "../documents";

it("asks once for the information types wanted at the same moment, and again afterwards", async () => {
  let asked = 0;
  server.use(
    http.get(apiPath("/documents"), () => {
      asked++;
      return HttpResponse.json({ result: [], totalCount: 0 });
    }),
  );

  await Promise.all([informationTypeLabels(), documentMethods.listInformationTypes()]);
  expect(asked).toBe(1);

  await documentMethods.listInformationTypes();
  expect(asked).toBe(2);
});
