import { drizzle } from "drizzle-orm/d1";
import type { Env } from "../../env";
import * as schema from "./schema";

export const securityDb = (env: Env) => drizzle(env.SECURITY_DB, { schema });
