import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";
import { run } from "./boundary";
import * as ops from "./ops";

export const getDashboard = createServerFn({ method: "GET" }).handler(() => run(() => ops.dashboardPage(env, getRequestHeaders())));
