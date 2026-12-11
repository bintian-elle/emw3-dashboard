import "server-only";

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Pool } from "pg";
import type { ScriptLabProject } from "./script-lab-project";

const run = promisify(execFile);
const databases = { public: "emw3_script_lab", internal: "emw3_script_lab_internal" } as const;
export type ScriptLabVisibility = keyof typeof databases;
const pools: Partial<Record<ScriptLabVisibility, Pool>> = {};

export async function queryScriptLab<Row extends Record<string, unknown>>(query: string, params: string[] = [], localTimeout = 8000): Promise<Row[]> {
  return queryScriptLabFor("public", query, params, localTimeout);
}

export async function queryScriptLabFor<Row extends Record<string, unknown>>(visibility: ScriptLabVisibility, query: string, params: string[] = [], localTimeout = visibility === "internal" ? 18000 : 8000): Promise<Row[]> {
  const database = databases[visibility];
  const forwardedSocket = process.env.NODE_ENV === "development" ? process.env.SCRIPT_LAB_DEV_PG_SOCKET : undefined;
  if (!forwardedSocket && process.env.NODE_ENV === "development" && process.platform !== "linux") {
    // SSH runs psql as the EC2 login using peer authentication. Encode bound values for psql.
    const sql = query.replace(/\$(\d+)/g, (_, number: string) => {
      const hex = Buffer.from(params[Number(number) - 1], "utf8").toString("hex");
      return `convert_from(decode('${hex}', 'hex'), 'UTF8')`;
    });
    const command = run("ssh", [
      "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "EMW3_ANC_AI",
      `psql -X -At -v ON_ERROR_STOP=1 -d ${database}`,
    ], { timeout: localTimeout });
    command.child.stdin?.on("error", () => undefined);
    command.child.stdin?.end(`WITH result AS (${sql}) SELECT row_to_json(result) FROM result;\n`);
    const { stdout } = await command;
    return stdout.trim() ? stdout.trim().split("\n").map((line) => JSON.parse(line) as Row) : [];
  }

  const pool = pools[visibility] ??= new Pool({
    database,
    host: forwardedSocket || "/var/run/postgresql",
    user: forwardedSocket ? "ubuntu" : undefined,
    max: 2,
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
  });
  const { rows } = await pool.query<Row>(query, params);
  return rows;
}

/** Both entry points use the same EC2 record. Public reads only accept published Biceek data. */
export async function loadScriptLabProject(visibility: ScriptLabVisibility): Promise<ScriptLabProject | null> {
  const published = visibility === "public" ? " AND is_published" : "";
  const [project] = await queryScriptLabFor<ScriptLabProject & Record<string, unknown>>(visibility,
    `SELECT slug, brand, product, workspace FROM script_lab.projects WHERE slug = 'biceek'${published}`,
  );
  return project ?? null;
}
