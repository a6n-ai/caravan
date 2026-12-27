import { expect, it } from "vitest";
import { PageError } from "../src/components/page-error";
import { getRouter } from "../src/router";

it("answers a page that fails to load with a toast and a Retry, not the framework's own error box", () => {
  expect(getRouter().options.defaultErrorComponent).toBe(PageError);
});
