import { keepPageOnFilter, navigationDefaults } from "@foundry/navigation/router";
import { createRouter } from "@tanstack/react-router";
import { PageError } from "./components/page-error";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  return keepPageOnFilter(createRouter({ ...navigationDefaults, routeTree, defaultErrorComponent: PageError }));
}
