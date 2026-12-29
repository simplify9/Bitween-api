import { render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { expect, it } from "vitest";
import { useFirstPagePastTheEnd } from "../listParams";

function List({ offset, total }: { offset: number; total: number }) {
  useFirstPagePastTheEnd(offset, total);
  return <p>{useLocation().search}</p>;
}
const at = (offset: number, total: number) =>
  render(
    <MemoryRouter initialEntries={[`/partners?q=a&offset=${offset}`]}>
      <List offset={offset} total={total} />
    </MemoryRouter>,
  );

it("goes to the first page when the address points past the end, keeping the search", async () => {
  at(500, 38);
  expect(await screen.findByText("?q=a")).toBeVisible();
});

it("stays put on a real page, and while the list hasn't answered", () => {
  at(25, 38);
  expect(screen.getByText("?q=a&offset=25")).toBeVisible();
  at(50, 0);
  expect(screen.getByText("?q=a&offset=50")).toBeVisible();
});
