import { attachDatabasePool } from "@vercel/functions";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import * as schema from "./schema";

const pool = new Pool({ connectionString: env.DATABASE_URL });

// On Vercel, lets the platform close idle clients before a function instance
// is suspended, so suspended instances do not hold Neon connections open.
// Outside Vercel (local dev, tests, scripts) it does nothing.
attachDatabasePool(pool);

export const db = drizzle(pool, { schema });
export type Db = typeof db;
