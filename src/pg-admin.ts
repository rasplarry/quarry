import type { Client } from "pg";

export interface AdminHelpers {
  /** Runs task on a dedicated admin session (separate from the user's query session, so it never queues behind a long query). */
  withAdminPg<T>(config: unknown, task: (client: Client) => Promise<T>): Promise<T>;
  quoteIdent(value: string): string;
  quoteLiteral(value: unknown): string;
}

type Body = Record<string, unknown>;
type Flags = Record<string, boolean>;

const TABLE_PRIVILEGES = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"];
const SCHEMA_PRIVILEGES = ["USAGE", "CREATE"];
const DATABASE_PRIVILEGES = ["CONNECT", "CREATE", "TEMPORARY"];

function positiveInt(value: unknown, label: string): number {
  const number = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof number !== "number" || !Number.isInteger(number) || number <= 0 || number > 2147483647) {
    throw new Error(`${label} must be a positive integer.`);
  }
  return number;
}

function requiredName(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.includes("\0")) throw new Error(`${label} is required.`);
  return value;
}

function flags(granted: string[], names: string[]): Flags {
  return Object.fromEntries(names.map((name) => [name, granted.includes(name)]));
}

async function listProcesses(client: Client, body: Body) {
  const includeIdle = body.includeIdle !== false;
  const includeSystem = body.includeSystem === true;
  // Signal rules mirror pg_signal_backend(): superusers may signal anyone; others need privileges of the
  // target's role or pg_signal_backend, and never superuser or role-less (auxiliary) backends.
  const result = await client.query(`
    with me as (
      select rolsuper, pg_has_role(current_user, 'pg_signal_backend', 'USAGE') as signal_any
      from pg_roles where rolname = current_user
    )
    select
      a.pid, a.usename, a.application_name, host(a.client_addr) as client_addr, a.backend_type, a.state,
      a.wait_event_type, a.wait_event, a.xact_start, a.query_start, a.state_change,
      case when a.state = 'active' then extract(epoch from now() - a.query_start)::float8 end as duration_seconds,
      a.query, a.datname, a.pid = pg_backend_pid() as is_self,
      case
        when me.rolsuper then true
        when r.oid is null or r.rolsuper then false
        else me.signal_any or pg_has_role(current_user, r.oid, 'USAGE')
      end as can_signal
    from pg_stat_activity a
    cross join me
    left join pg_roles r on r.oid = a.usesysid
    where ($1 or a.state is distinct from 'idle')
      -- Without pg_read_all_stats, other roles' rows have backend_type NULL; keep the ones tied to a user and database.
      and ($2 or a.backend_type = 'client backend' or (a.backend_type is null and a.usesysid is not null and a.datname is not null))
    order by a.pid
  `, [includeIdle, includeSystem]);
  return result.rows;
}

async function signalBackend(client: Client, pid: number, fn: "pg_cancel_backend" | "pg_terminate_backend") {
  const self = await client.query("select pg_backend_pid() as pid");
  if (self.rows[0].pid === pid) throw new Error("Refusing to signal Quarry's own admin session.");
  try {
    const result = await client.query(`select ${fn}($1::int) as signalled`, [pid]);
    return { signalled: result.rows[0].signalled === true };
  } catch (error) {
    // The DETAIL line says which role is required; keep it in the message the client shows.
    if (error?.detail) error.message = `${error.message}\n${error.detail}`;
    throw error;
  }
}

async function listRoles(client: Client, body: Body) {
  const me = await client.query(`
    select current_user::text as current_user, rolsuper, rolcreaterole from pg_roles where rolname = current_user
  `);
  const roles = await client.query(`
    select
      r.rolname, r.rolsuper, r.rolinherit, r.rolcreaterole, r.rolcreatedb, r.rolcanlogin,
      r.rolreplication, r.rolbypassrls, r.rolconnlimit, r.rolvaliduntil,
      array(
        select distinct g.rolname::text from pg_auth_members m join pg_roles g on g.oid = m.roleid
        where m.member = r.oid order by 1
      ) as member_of
    from pg_roles r
    where $1 or r.rolname !~ '^pg_'
    order by r.rolname
  `, [body.includeSystem === true]);
  const current = me.rows[0] || {};
  return {
    current_user: current.current_user,
    is_superuser: current.rolsuper === true,
    can_create_role: current.rolsuper === true || current.rolcreaterole === true,
    roles: roles.rows
  };
}

async function loadPrivileges(client: Client, role: string, schema: string) {
  const roleRow = await client.query("select oid from pg_roles where rolname = $1", [role]);
  if (!roleRow.rows[0]) throw new Error(`Role "${role}" does not exist.`);
  const schemaRow = await client.query("select oid from pg_namespace where nspname = $1", [schema]);
  if (!schemaRow.rows[0]) throw new Error(`Schema "${schema}" does not exist.`);
  const roleOid = roleRow.rows[0].oid;
  const schemaOid = schemaRow.rows[0].oid;
  // direct = explicit ACL entries for this role (what GRANT/REVOKE toggles);
  // effective = has_*_privilege, which also counts membership, PUBLIC, ownership and superuser.
  const database = await client.query(`
    select d.datname as name,
      array(select distinct a.privilege_type from aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a where a.grantee = $1::oid) as direct,
      array(select p from unnest($2::text[]) p where has_database_privilege($1::oid, d.oid, p)) as effective
    from pg_database d where d.datname = current_database()
  `, [roleOid, DATABASE_PRIVILEGES]);
  const namespace = await client.query(`
    select n.nspname as name,
      array(select distinct a.privilege_type from aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a where a.grantee = $1::oid) as direct,
      array(select p from unnest($2::text[]) p where has_schema_privilege($1::oid, n.oid, p)) as effective
    from pg_namespace n where n.oid = $3::oid
  `, [roleOid, SCHEMA_PRIVILEGES, schemaOid]);
  const tables = await client.query(`
    select c.relname as name, c.relkind::text as kind,
      array(select distinct a.privilege_type from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a where a.grantee = $1::oid) as direct,
      array(select p from unnest($2::text[]) p where has_table_privilege($1::oid, c.oid, p)) as effective
    from pg_class c
    where c.relnamespace = $3::oid and c.relkind in ('r', 'p', 'v', 'm', 'f')
    order by c.relname
  `, [roleOid, TABLE_PRIVILEGES, schemaOid]);
  const describe = (row, names: string[]) => ({ name: row.name, direct: flags(row.direct, names), effective: flags(row.effective, names) });
  return {
    role,
    database: describe(database.rows[0], DATABASE_PRIVILEGES),
    schema: describe(namespace.rows[0], SCHEMA_PRIVILEGES),
    tables: tables.rows.map((row) => ({ ...describe(row, TABLE_PRIVILEGES), kind: row.kind }))
  };
}

export async function routeAdmin(pathname: string, body: any, helpers: AdminHelpers): Promise<{ handled: boolean; data?: unknown }> {
  const input: Body = body && typeof body === "object" ? body : {};
  const run = <T>(task: (client: Client) => Promise<T>) => helpers.withAdminPg(input.config, task);
  switch (pathname) {
    case "/api/admin/processes":
      return { handled: true, data: await run((client) => listProcesses(client, input)) };
    case "/api/admin/cancel-backend": {
      const pid = positiveInt(input.pid, "pid");
      return { handled: true, data: await run((client) => signalBackend(client, pid, "pg_cancel_backend")) };
    }
    case "/api/admin/terminate-backend": {
      const pid = positiveInt(input.pid, "pid");
      return { handled: true, data: await run((client) => signalBackend(client, pid, "pg_terminate_backend")) };
    }
    case "/api/admin/roles":
      return { handled: true, data: await run((client) => listRoles(client, input)) };
    case "/api/admin/privileges": {
      const role = requiredName(input.role, "Role name");
      const schema = requiredName(input.schema, "Schema name");
      return { handled: true, data: await run((client) => loadPrivileges(client, role, schema)) };
    }
    default:
      return { handled: false };
  }
}
