import { expect, test } from "vitest";
import { SECRET_SENTINEL } from "../../api";
import { retypeMessage, secretsToRetype } from "../storedSecrets";

const saved = { Host: "db.old", Database: "shop", Password: SECRET_SENTINEL };

test("a new host asks for the stored password again", () => {
  expect(secretsToRetype(saved, { ...saved, Host: "db.new" })).toEqual({ changed: "Host", secrets: ["Password"] });
  expect(retypeMessage(saved, { ...saved, Host: "db.new" })).toBe(
    "Host changed, so stored secrets aren't kept. Enter Password again.",
  );
});

test("typed again, or with the host put back, there is nothing to ask", () => {
  expect(secretsToRetype(saved, { ...saved, Host: "db.new", Password: "typed" })).toBeNull();
  expect(secretsToRetype(saved, { ...saved })).toBeNull();
});

test("a setting that says nothing about where it connects keeps the password", () => {
  expect(secretsToRetype(saved, { ...saved, Database: "shop2" })).toBeNull();
});

test("a port added counts, whatever its spelling", () => {
  expect(secretsToRetype(saved, { ...saved, SMTP_PORT: "26" })?.changed).toBe("SMTP_PORT");
});
