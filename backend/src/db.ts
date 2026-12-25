import { readFile } from "node:fs/promises";
import pg from "pg";
import { config } from "./config.ts";

export const pool = new pg.Pool({ connectionString: config.databaseUrl });
// Without a listener, a database restart would end the whole backend. The next query opens a new connection.
pool.on("error", (error) => console.warn("A database connection was lost:", error.message));

export async function migrate(): Promise<void> {
  await pool.query(await readFile(new URL("./schema.sql", import.meta.url), "utf8"));
}

export async function query<Row extends pg.QueryResultRow>(sql: string, values: unknown[] = []): Promise<Row[]> {
  return (await pool.query<Row>(sql, values)).rows;
}
