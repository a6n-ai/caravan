import { navigationDefaults } from "@foundry/navigation/router";
import { expect, test } from "vitest";
import { getRouter } from "../src/router";

test("the console uses the shared navigation timing, preloading and caching", () => {
  expect(getRouter().options).toMatchObject(navigationDefaults);
});
