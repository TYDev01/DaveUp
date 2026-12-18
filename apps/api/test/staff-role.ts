// Tests make someone DaveUp staff by giving them a built-in staff role (migration 0034).
import { sql } from "kysely";

/** The id of a built-in staff role, for `staff_role_id` in an insert or update. */
export const staffRole = (key = "super_admin") => sql<string>`(select id from staff_role where key = ${key})`;
