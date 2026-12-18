import assert from "node:assert/strict";
import test from "node:test";

import { accountName, initialsFor } from "./account.ts";

test("initialsFor takes first and last initials, or two letters of a single name", () => {
  assert.equal(initialsFor("Isaac MUSHIMIYIMANA"), "IM");
  assert.equal(initialsFor("  liliane   umutoni  "), "LU");
  assert.equal(initialsFor("isaac"), "IS");
  assert.equal(initialsFor("A"), "A");
  assert.equal(initialsFor("Élodie Durand"), "ÉD");
  assert.equal(initialsFor("   "), "?");
});

test("accountName prefers name, then username, then the fallback", () => {
  assert.equal(accountName({ name: "  Liliane Umutoni ", username: "liliane", email: "l@example.com" }), "Liliane Umutoni");
  assert.equal(accountName({ name: "  ", username: "liliane", email: "l@example.com" }), "liliane");
  assert.equal(accountName({ name: 42, username: null }, "l@example.com"), "l@example.com");
  assert.equal(accountName({}, ""), "Farm member");
  assert.equal(accountName(null), "Farm member");
  assert.equal(accountName({ name: "x".repeat(300) }).length, 120);
});
