import { describe, expect, test } from "bun:test";
import { first, must } from "../testing/must";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getDb } from "./client";
import { migrate } from "./migrate";

async function insertSong(db: ReturnType<typeof getDb>): Promise<{ id: string }> {
  const email = `test-${crypto.randomUUID()}@example.com`;
  const user = first(await db<{ id: string }[]>`
    INSERT INTO users (email, password_hash) VALUES (${email}, 'x') RETURNING id
  `, "user");
  const song = first(await db<{ id: string }[]>`
    INSERT INTO songs (user_id, name) VALUES (${user.id}, 'Test Song') RETURNING id
  `, "song");
  return song;
}

function read0007(): Promise<string> {
  return readFile(path.join(import.meta.dir, "migrations", "0007_email_lowercase.sql"), "utf8");
}

async function captureError(query: PromiseLike<unknown>): Promise<unknown> {
  try {
    await query;
  } catch (err) {
    return err;
  }
  throw new Error("expected the query to fail");
}

function sqlState(err: unknown): unknown {
  return (err as { errno?: unknown }).errno;
}

describe("migrate", () => {
  test("running migrate twice is a no-op the second time (R2, R3, R4)", async () => {
    await migrate();
    const db = getDb();
    const before = await db<{ filename: string }[]>`SELECT filename FROM schema_migrations ORDER BY filename`;
    expect(before.map((r) => r.filename)).toEqual([
      "0001_init.sql",
      "0002_audit_columns.sql",
      "0003_song_files_ordering.sql",
      "0004_multiple_presets_per_song.sql",
      "0005_plan_tiers.sql",
      "0006_user_roles_and_plan_changes.sql",
      "0007_email_lowercase.sql",
      "0008_pedal_parameters.sql",
      "0009_pedal_image_mime_type.sql",
      "0010_pedal_catalog_metadata.sql",
      "0011_song_pedal_config_object.sql",
    ]);

    await migrate(); // must not throw, must not duplicate rows
    const after = await db<{ filename: string }[]>`SELECT filename FROM schema_migrations ORDER BY filename`;
    expect(after).toEqual(before);
  });

  test("song_files, pedal_catalog, song_pedal_configs gain a NOT NULL updated_at defaulting to now() (R6)", async () => {
    const db = getDb();
    const rows = await db<{ table_name: string; column_default: string; is_nullable: string }[]>`
      SELECT table_name, column_default, is_nullable FROM information_schema.columns
      WHERE table_name IN ('song_files', 'pedal_catalog', 'song_pedal_configs')
        AND column_name = 'updated_at'
    `;
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.is_nullable).toBe("NO");
      expect(row.column_default).toContain("now()");
    }
  });

  test("every table gains a nullable deleted_at column with no default (R7)", async () => {
    const db = getDb();
    const rows = await db<{ table_name: string; column_default: string | null; is_nullable: string }[]>`
      SELECT table_name, column_default, is_nullable FROM information_schema.columns
      WHERE table_name IN ('users', 'songs', 'song_files', 'pedal_catalog', 'song_pedal_configs')
        AND column_name = 'deleted_at'
    `;
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(row.is_nullable).toBe("YES");
      expect(row.column_default).toBeNull();
    }
  });

  test("song_files has a NOT NULL sort_order column defaulting to 0 (R9)", async () => {
    const db = getDb();
    const col = first(await db<{ column_default: string; is_nullable: string }[]>`
      SELECT column_default, is_nullable FROM information_schema.columns
      WHERE table_name = 'song_files' AND column_name = 'sort_order'
    `, "col");
    expect(col.is_nullable).toBe("NO");
    expect(col.column_default).toContain("0");
  });

  test("songs has no pedal_preset_name column after migration 0004 (multiple_presets_per_song R1)", async () => {
    const db = getDb();
    const rows = await db<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'songs' AND column_name = 'pedal_preset_name'
    `;
    expect(rows).toHaveLength(0);
  });

  test("song_files.pedal_preset_name is a nullable VARCHAR(255) with no default (multiple_presets_per_song R2)", async () => {
    const db = getDb();
    const col = first(await db<
      {
        data_type: string;
        character_maximum_length: number;
        is_nullable: string;
        column_default: string | null;
      }[]
    >`
      SELECT data_type, character_maximum_length, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_name = 'song_files' AND column_name = 'pedal_preset_name'
    `, "col");
    expect(col.data_type).toBe("character varying");
    expect(col.character_maximum_length).toBe(255);
    expect(col.is_nullable).toBe("YES");
    expect(col.column_default).toBeNull();
  });

  test("re-executing the 0004 SQL on an already-migrated database does not throw (multiple_presets_per_song R3)", async () => {
    const db = getDb();
    const sql = await readFile(
      path.join(import.meta.dir, "migrations", "0004_multiple_presets_per_song.sql"),
      "utf8",
    );
    await db.unsafe(sql);
    await db.unsafe(sql);

    const idx = first(await db<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes
      WHERE tablename = 'song_files' AND indexname = 'idx_song_files_preset_sort_order'
    `, "idx");
    expect(idx.indexname).toBe("idx_song_files_preset_sort_order");
    const old = await db<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes
      WHERE tablename = 'song_files' AND indexname = 'idx_song_files_one_preset_per_song'
    `;
    expect(old).toHaveLength(0);
  });

  test("two active preset rows with different sort_order for the same song are accepted (multiple_presets_per_song R4)", async () => {
    const db = getDb();
    const song = await insertSong(db);
    await db`
      INSERT INTO song_files (song_id, kind, storage_key, original_filename, mime_type, byte_size, sort_order, pedal_preset_name)
      VALUES (${song.id}, 'preset', 'k1', 'a.prst', 'application/octet-stream', 10, 0, 'A')
    `;
    await db`
      INSERT INTO song_files (song_id, kind, storage_key, original_filename, mime_type, byte_size, sort_order, pedal_preset_name)
      VALUES (${song.id}, 'preset', 'k2', 'b.prst', 'application/octet-stream', 10, 1, 'B')
    `;

    const rows = await db<{ sort_order: number; pedal_preset_name: string }[]>`
      SELECT sort_order, pedal_preset_name FROM song_files
      WHERE song_id = ${song.id} AND kind = 'preset' AND deleted_at IS NULL
      ORDER BY sort_order ASC
    `;
    expect(rows.map((r) => [r.sort_order, r.pedal_preset_name])).toEqual([
      [0, "A"],
      [1, "B"],
    ]);
  });

  test("a second active preset row with the same sort_order is rejected (multiple_presets_per_song R5; supersedes songs_schema_migrations R10, R11)", async () => {
    const db = getDb();
    const song = await insertSong(db);
    await db`
      INSERT INTO song_files (song_id, kind, storage_key, original_filename, mime_type, byte_size, sort_order)
      VALUES (${song.id}, 'preset', 'k1', 'a.prst', 'application/octet-stream', 10, 0)
    `;

    // Bun.sql's tagged-template result is a `Query` thenable; bun:test's
    // `expect().rejects.toThrow()` hangs on it instead of observing the
    // rejection. Wrapping in `Promise.resolve(...)` normalizes it to a
    // native Promise so the matcher behaves.
    await expect(
      Promise.resolve(
        db`
          INSERT INTO song_files (song_id, kind, storage_key, original_filename, mime_type, byte_size, sort_order)
          VALUES (${song.id}, 'preset', 'k2', 'b.prst', 'application/octet-stream', 10, 0)
        `,
      ),
    ).rejects.toThrow();
  });

  test("a non-preset row with a non-NULL pedal_preset_name is rejected on INSERT and UPDATE (multiple_presets_per_song R6)", async () => {
    const db = getDb();
    const song = await insertSong(db);

    await expect(
      Promise.resolve(
        db`
          INSERT INTO song_files (song_id, kind, storage_key, original_filename, mime_type, byte_size, pedal_preset_name)
          VALUES (${song.id}, 'ir', 'k1', 'a.wav', 'audio/wav', 10, 'Nope')
        `,
      ),
    ).rejects.toThrow();

    const ir = first(await db<{ id: string }[]>`
      INSERT INTO song_files (song_id, kind, storage_key, original_filename, mime_type, byte_size)
      VALUES (${song.id}, 'ir', 'k2', 'b.wav', 'audio/wav', 10) RETURNING id
    `, "ir");
    await expect(
      Promise.resolve(db`UPDATE song_files SET pedal_preset_name = 'Nope' WHERE id = ${ir.id}`),
    ).rejects.toThrow();
  });

  test("soft-deleting a preset row allows inserting its replacement (R8)", async () => {
    const db = getDb();
    const email = `test-${crypto.randomUUID()}@example.com`;
    const user = first(await db<{ id: string }[]>`
      INSERT INTO users (email, password_hash) VALUES (${email}, 'x') RETURNING id
    `, "user");
    const song = first(await db<{ id: string }[]>`
      INSERT INTO songs (user_id, name) VALUES (${user.id}, 'Test Song') RETURNING id
    `, "song");
    const oldPreset = first(await db<{ id: string }[]>`
      INSERT INTO song_files (song_id, kind, storage_key, original_filename, mime_type, byte_size)
      VALUES (${song.id}, 'preset', 'k1', 'a.syx', 'application/octet-stream', 10) RETURNING id
    `, "oldPreset");

    await db`UPDATE song_files SET deleted_at = NOW() WHERE id = ${oldPreset.id}`;

    // must NOT throw now that the only existing preset row is soft-deleted
    await db`
      INSERT INTO song_files (song_id, kind, storage_key, original_filename, mime_type, byte_size)
      VALUES (${song.id}, 'preset', 'k2', 'b.syx', 'application/octet-stream', 10)
    `;

    const active = await db<{ storage_key: string }[]>`
      SELECT storage_key FROM song_files
      WHERE song_id = ${song.id} AND kind = 'preset' AND deleted_at IS NULL
    `;
    expect(active.map((r) => r.storage_key)).toEqual(["k2"]);
  });

  test("multiple ir/nam song_files rows with independent sort_order are allowed (R12, R13)", async () => {
    const db = getDb();
    const email = `test-${crypto.randomUUID()}@example.com`;
    const user = first(await db<{ id: string }[]>`
      INSERT INTO users (email, password_hash) VALUES (${email}, 'x') RETURNING id
    `, "user");
    const song = first(await db<{ id: string }[]>`
      INSERT INTO songs (user_id, name) VALUES (${user.id}, 'Test Song') RETURNING id
    `, "song");
    await db`
      INSERT INTO song_files (song_id, kind, storage_key, original_filename, mime_type, byte_size, sort_order)
      VALUES (${song.id}, 'ir', 'k1', 'a.wav', 'audio/wav', 10, 0)
    `;
    await db`
      INSERT INTO song_files (song_id, kind, storage_key, original_filename, mime_type, byte_size, sort_order)
      VALUES (${song.id}, 'ir', 'k2', 'b.wav', 'audio/wav', 10, 1)
    `;

    const rows = await db<{ storage_key: string }[]>`
      SELECT storage_key FROM song_files
      WHERE song_id = ${song.id} AND kind = 'ir'
      ORDER BY sort_order ASC
    `;
    expect(rows.map((r) => r.storage_key)).toEqual(["k1", "k2"]);

    const idx = first(await db<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes
      WHERE tablename = 'song_files' AND indexname = 'idx_song_files_song_id_kind_sort_order'
    `, "idx");
    expect(idx.indexname).toBe("idx_song_files_song_id_kind_sort_order");
  });

  test("users.plan rejects a non-tier value and accepts free/basic/premium (plan_tiers R1)", async () => {
    const db = getDb();
    const email = `tier-${crypto.randomUUID()}@example.com`;
    const user = first(await db<{ id: string }[]>`
      INSERT INTO users (email, password_hash) VALUES (${email}, 'x') RETURNING id
    `, "user");
    await expect(
      Promise.resolve(db`UPDATE users SET plan = 'gold' WHERE id = ${user!.id}`),
    ).rejects.toThrow();
    await expect(
      Promise.resolve(
        db`INSERT INTO users (email, password_hash, plan)
           VALUES (${`tier-${crypto.randomUUID()}@example.com`}, 'x', 'paid')`,
      ),
    ).rejects.toThrow();
    for (const plan of ["free", "basic", "premium"]) {
      await db`UPDATE users SET plan = ${plan} WHERE id = ${user!.id}`;
      const row = first(await db<{ plan: string }[]>`SELECT plan FROM users WHERE id = ${user!.id}`, "row");
      expect(row!.plan).toBe(plan);
    }
  });

  test("0005 maps legacy plan values to premium, keeps tier values and row counts, restores the CHECK (plan_tiers R2, R3, R4)", async () => {
    const db = getDb();
    const sql = await readFile(path.join(import.meta.dir, "migrations", "0005_plan_tiers.sql"), "utf8");
    const ids: Record<string, string> = {};
    for (const plan of ["free", "basic", "premium"]) {
      const u = first(await db<{ id: string }[]>`
        INSERT INTO users (email, password_hash, plan)
        VALUES (${`tier-${crypto.randomUUID()}@example.com`}, 'x', ${plan}) RETURNING id
      `, "u");
      ids[plan] = u!.id;
    }
    const legacy = first(await db<{ id: string }[]>`
      INSERT INTO users (email, password_hash)
      VALUES (${`tier-${crypto.randomUUID()}@example.com`}, 'x') RETURNING id
    `, "legacy");

    await db`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_plan_tier`;
    try {
      await db`UPDATE users SET plan = 'paid' WHERE id = ${legacy!.id}`;
      const countRows = async () => {
        const r = first(await db<{ users: number; songs: number; files: number }[]>`
          SELECT (SELECT COUNT(*)::int FROM users) AS users,
                 (SELECT COUNT(*)::int FROM songs) AS songs,
                 (SELECT COUNT(*)::int FROM song_files) AS files
        `, "r");
        return r!;
      };
      const before = await countRows();

      await db.unsafe(sql);

      expect(await countRows()).toEqual(before);
    } finally {
      await db.unsafe(sql);
    }

    const legacyRow = first(await db<{ plan: string }[]>`SELECT plan FROM users WHERE id = ${legacy!.id}`, "legacyRow");
    expect(legacyRow!.plan).toBe("premium");
    for (const [plan, id] of Object.entries(ids)) {
      const row = first(await db<{ plan: string }[]>`SELECT plan FROM users WHERE id = ${id}`, "row");
      expect(row!.plan).toBe(plan);
    }
    const constraint = first(await db<{ conname: string }[]>`
      SELECT conname FROM pg_constraint WHERE conname = 'users_plan_tier'
    `, "constraint");
    expect(constraint!.conname).toBe("users_plan_tier");
  });

  test("re-executing the 0005 SQL on an already-migrated database does not throw (plan_tiers R5)", async () => {
    const db = getDb();
    const sql = await readFile(path.join(import.meta.dir, "migrations", "0005_plan_tiers.sql"), "utf8");
    await db.unsafe(sql);
    await db.unsafe(sql);
  });

  test("a user inserted without role gets role 'user' (plan_management_admin R1)", async () => {
    const db = getDb();
    const user = first(await db<{ role: string }[]>`
      INSERT INTO users (email, password_hash)
      VALUES (${`role-${crypto.randomUUID()}@example.com`}, 'x') RETURNING role
    `, "user");
    expect(user!.role).toBe("user");
  });

  test("users.role rejects a non-role value and accepts user/admin (plan_management_admin R2)", async () => {
    const db = getDb();
    const user = first(await db<{ id: string }[]>`
      INSERT INTO users (email, password_hash)
      VALUES (${`role-${crypto.randomUUID()}@example.com`}, 'x') RETURNING id
    `, "user");
    await expect(
      Promise.resolve(db`UPDATE users SET role = 'owner' WHERE id = ${user!.id}`),
    ).rejects.toThrow();
    await expect(
      Promise.resolve(
        db`INSERT INTO users (email, password_hash, role)
           VALUES (${`role-${crypto.randomUUID()}@example.com`}, 'x', 'root')`,
      ),
    ).rejects.toThrow();
    for (const role of ["admin", "user"]) {
      await db`UPDATE users SET role = ${role} WHERE id = ${user!.id}`;
      const row = first(await db<{ role: string }[]>`SELECT role FROM users WHERE id = ${user!.id}`, "row");
      expect(row!.role).toBe(role);
    }
  });

  test("plan_changes has exactly the audit columns (plan_management_admin R3)", async () => {
    const db = getDb();
    const rows = await db<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'plan_changes' ORDER BY ordinal_position
    `;
    expect(rows.map((r) => r.column_name)).toEqual([
      "id",
      "user_id",
      "old_plan",
      "new_plan",
      "changed_by",
      "created_at",
    ]);
  });

  test("re-executing the 0006 SQL on an already-migrated database does not throw (plan_management_admin R4)", async () => {
    const db = getDb();
    const sql = await readFile(
      path.join(import.meta.dir, "migrations", "0006_user_roles_and_plan_changes.sql"),
      "utf8",
    );
    await db.unsafe(sql);
    await db.unsafe(sql);
    const constraint = first(await db<{ conname: string }[]>`
      SELECT conname FROM pg_constraint WHERE conname = 'users_role_valid'
    `, "constraint");
    expect(constraint!.conname).toBe("users_role_valid");
  });

  test("0007 normalizes emails and bumps updated_at only on changed rows (email_lowercase_normalization R15, R16, R17)", async () => {
    const db = getDb();
    const sql = await read0007();
    const id = crypto.randomUUID();
    const mixed = `  MiXed-${id}@Example.COM `;
    const clean = `clean-${id}@example.com`;
    const rollbackSentinel = new Error("rollback");
    await expect(
      db.begin(async (tx) => {
        const a = first(await tx<{ id: string }[]>`
          INSERT INTO users (email, password_hash, updated_at)
          VALUES (${mixed}, 'x', '2000-01-01T00:00:00Z') RETURNING id
        `, "a");
        const b = first(await tx<{ id: string }[]>`
          INSERT INTO users (email, password_hash, updated_at)
          VALUES (${clean}, 'x', '2000-01-01T00:00:00Z') RETURNING id
        `, "b");

        await tx.unsafe(sql);

        const rowA = first(await tx<{ email: string; updated_at: Date }[]>`
          SELECT email, updated_at FROM users WHERE id = ${a!.id}
        `, "rowA");
        const rowB = first(await tx<{ email: string; updated_at: Date }[]>`
          SELECT email, updated_at FROM users WHERE id = ${b!.id}
        `, "rowB");
        expect(rowA!.email).toBe(`mixed-${id}@example.com`);
        expect(rowA!.updated_at.getTime()).toBeGreaterThan(Date.parse("2000-01-01T00:00:00Z"));
        expect(rowB!.email).toBe(clean);
        expect(rowB!.updated_at.getTime()).toBe(Date.parse("2000-01-01T00:00:00Z"));
        throw rollbackSentinel;
      }),
    ).rejects.toBe(rollbackSentinel);
  });

  test("0007 aborts on a case-insensitive collision (live + soft-deleted) and changes no email (email_lowercase_normalization R18, R19)", async () => {
    const db = getDb();
    const sql = await read0007();
    const id = crypto.randomUUID();
    const inserted = [`col-${id}@example.com`, `COL-${id}@EXAMPLE.COM`, `Keep-${id}@Example.com`];
    const rollbackSentinel = new Error("rollback");
    await expect(
      db.begin(async (tx) => {
        await tx`DROP INDEX users_email_lower_key`;
        const live = first(await tx<{ id: string }[]>`
          INSERT INTO users (email, password_hash) VALUES (${inserted[0]!}, 'x') RETURNING id
        `, "live");
        const deleted = first(await tx<{ id: string }[]>`
          INSERT INTO users (email, password_hash, deleted_at)
          VALUES (${inserted[1]!}, 'x', NOW()) RETURNING id
        `, "deleted");
        const keep = first(await tx<{ id: string }[]>`
          INSERT INTO users (email, password_hash) VALUES (${inserted[2]!}, 'x') RETURNING id
        `, "keep");

        let caught: unknown;
        try {
          await tx.savepoint(async (sp) => {
            await sp.unsafe(sql);
          });
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(Error);
        const message = (caught as Error).message;
        expect(message).toContain("case-insensitive email collision");
        expect(message).toContain(`col-${id}@example.com`);
        expect(message).toContain(live!.id);
        expect(message).toContain(deleted!.id);

        const rows = await tx<{ email: string }[]>`
          SELECT email FROM users WHERE id IN (${live!.id}, ${deleted!.id}, ${keep!.id})
          ORDER BY created_at, id
        `;
        expect(rows.map((r) => r.email).sort()).toEqual([...inserted].sort());
        throw rollbackSentinel;
      }),
    ).rejects.toBe(rollbackSentinel);
  });

  test("a case-variant INSERT/UPDATE is rejected with 23505, also against a soft-deleted row (email_lowercase_normalization R20)", async () => {
    const db = getDb();
    for (const softDeleted of [false, true]) {
      const id = crypto.randomUUID();
      const firstUser = first(await db<{ id: string }[]>`
        INSERT INTO users (email, password_hash) VALUES (${`x-${id}@example.com`}, 'x') RETURNING id
      `, "first user");
      if (softDeleted) await db`UPDATE users SET deleted_at = NOW() WHERE id = ${firstUser.id}`;

      const insertErr = await captureError(
        db`INSERT INTO users (email, password_hash) VALUES (${`X-${id}@example.com`}, 'x')`,
      );
      expect(sqlState(insertErr)).toBe("23505");

      const other = first(await db<{ id: string }[]>`
        INSERT INTO users (email, password_hash) VALUES (${`other-${id}@example.com`}, 'x') RETURNING id
      `, "other");
      const updateErr = await captureError(
        db`UPDATE users SET email = ${`X-${id}@Example.com`} WHERE id = ${other.id}`,
      );
      expect(sqlState(updateErr)).toBe("23505");
    }
  });

  test("users_email_key is gone and users_email_lower_key is a non-partial unique index on lower(email) (email_lowercase_normalization R21)", async () => {
    const db = getDb();
    const constraints = await db<{ conname: string }[]>`
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'users'::regclass AND conname = 'users_email_key'
    `;
    expect(constraints).toHaveLength(0);

    const indexes = await db<{ indexname: string; indexdef: string }[]>`
      SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'users'
    `;
    const lowerKey = indexes.find((i) => i.indexname === "users_email_lower_key");
    expect(lowerKey).toBeDefined();
    expect(lowerKey!.indexdef).toContain("UNIQUE");
    expect(lowerKey!.indexdef).toContain("lower(");
    expect(lowerKey!.indexdef).not.toContain(" WHERE ");
    const plainEmailUnique = indexes.filter(
      (i) => i.indexdef.includes("UNIQUE") && i.indexdef.endsWith("(email)"),
    );
    expect(plainEmailUnique).toHaveLength(0);
  });

  test("re-executing the 0007 SQL on an already-migrated database does not throw (email_lowercase_normalization R22)", async () => {
    const db = getDb();
    const sql = await read0007();
    await db.unsafe(sql);
    await db.unsafe(sql);
  });

  test("pedal_catalog.parameters is NOT NULL jsonb defaulting to '[]' (typed_parameter_definitions R4)", async () => {
    const db = getDb();
    const col = first(await db<
      { data_type: string; is_nullable: string; column_default: string | null }[]
    >`
      SELECT data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_name = 'pedal_catalog' AND column_name = 'parameters'
    `, "col");
    expect(col.data_type).toBe("jsonb");
    expect(col.is_nullable).toBe("NO");
    expect(col.column_default).toBe("'[]'::jsonb");

    const inserted = first(await db<{ parameters: unknown }[]>`
      INSERT INTO pedal_catalog (name, brand) VALUES (${`default-params-${crypto.randomUUID()}`}, 'Test Brand')
      RETURNING parameters
    `, "inserted");
    expect(inserted.parameters).toEqual([]);
  });

  test("re-executing the 0008 SQL on an already-migrated database does not throw (typed_parameter_definitions R4)", async () => {
    const db = getDb();
    const sql = await readFile(
      path.join(import.meta.dir, "migrations", "0008_pedal_parameters.sql"),
      "utf8",
    );
    await db.unsafe(sql);
    await db.unsafe(sql);

    const col = first(await db<{ column_default: string | null }[]>`
      SELECT column_default FROM information_schema.columns
      WHERE table_name = 'pedal_catalog' AND column_name = 'parameters'
    `, "col");
    expect(col.column_default).toBe("'[]'::jsonb");
  });

  test("pedal_catalog.reference_image_mime_type is nullable text and 0009 re-runs (serve_pedal_catalog_reference_image)", async () => {
    const db = getDb();
    const sql = await readFile(
      path.join(import.meta.dir, "migrations", "0009_pedal_image_mime_type.sql"),
      "utf8",
    );
    await db.unsafe(sql);

    const col = first(await db<{ data_type: string; is_nullable: string; column_default: string | null }[]>`
      SELECT data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_name = 'pedal_catalog' AND column_name = 'reference_image_mime_type'
    `, "col");
    expect(col).toEqual({ data_type: "text", is_nullable: "YES", column_default: null });
  });

  test("pedal_catalog brand/description/extras/is_editable columns (pedal_catalog_metadata R1)", async () => {
    const db = getDb();
    const cols = await db<
      {
        column_name: string;
        data_type: string;
        character_maximum_length: number | null;
        is_nullable: string;
        column_default: string | null;
      }[]
    >`
      SELECT column_name, data_type, character_maximum_length, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_name = 'pedal_catalog'
        AND column_name IN ('brand', 'description', 'extras', 'is_editable')
      ORDER BY column_name
    `;
    const byCol = Object.fromEntries(cols.map((c) => [c.column_name, c]));
    expect(byCol.brand).toEqual({
      column_name: "brand",
      data_type: "character varying",
      character_maximum_length: 255,
      is_nullable: "NO",
      column_default: null,
    });
    expect(byCol.description).toEqual({
      column_name: "description",
      data_type: "character varying",
      character_maximum_length: 2000,
      is_nullable: "YES",
      column_default: null,
    });
    expect(byCol.extras).toEqual({
      column_name: "extras",
      data_type: "jsonb",
      character_maximum_length: null,
      is_nullable: "NO",
      column_default: "'{}'::jsonb",
    });
    expect(byCol.is_editable).toEqual({
      column_name: "is_editable",
      data_type: "boolean",
      character_maximum_length: null,
      is_nullable: "NO",
      column_default: "true",
    });

    const name = `r1-default-${crypto.randomUUID()}`;
    const raw = first(await db<
      { name: string; description: unknown; extras: unknown; is_editable: boolean }[]
    >`
      INSERT INTO pedal_catalog (name, brand) VALUES (${name}, 'X')
      RETURNING name, description, extras, is_editable
    `, "raw");
    expect(raw.name).toBe(name);
    expect(raw.description).toBeNull();
    expect(raw.extras).toEqual({});
    expect(raw.is_editable).toBe(true);

    const bad1 = await captureError(
      db`INSERT INTO pedal_catalog (name, brand, extras) VALUES (${`bad-${crypto.randomUUID()}`}, 'X', '[]'::jsonb)`,
    );
    expect(sqlState(bad1)).toBe("23514");
    const bad2 = await captureError(
      db`INSERT INTO pedal_catalog (name, brand, extras) VALUES (${`bad-${crypto.randomUUID()}`}, 'X', '"x"'::jsonb)`,
    );
    expect(sqlState(bad2)).toBe("23514");

    const noBrand = await captureError(
      db`INSERT INTO pedal_catalog (name) VALUES (${`no-brand-${crypto.randomUUID()}`})`,
    );
    expect(sqlState(noBrand)).toBe("23502");
  });

  test("0010 backfills brand 'Valeton' on legacy rows and re-runs (pedal_catalog_metadata R2)", async () => {
    const db = getDb();
    const sql = await readFile(
      path.join(import.meta.dir, "migrations", "0010_pedal_catalog_metadata.sql"),
      "utf8",
    );

    const liveName = `legacy-live-${crypto.randomUUID()}`;
    const deletedName = `legacy-deleted-${crypto.randomUUID()}`;
    const bossName = `boss-${crypto.randomUUID()}`;

    await db`ALTER TABLE pedal_catalog DROP CONSTRAINT IF EXISTS pedal_catalog_extras_is_object`;
    await db`ALTER TABLE pedal_catalog ALTER COLUMN brand DROP NOT NULL`;
    await db`ALTER TABLE pedal_catalog ALTER COLUMN extras DROP NOT NULL`;
    await db`ALTER TABLE pedal_catalog ALTER COLUMN extras DROP DEFAULT`;

    try {
      const live = first(await db<{ id: string }[]>`
        INSERT INTO pedal_catalog (name, brand, description, extras, is_editable)
        VALUES (${liveName}, NULL, 'legacy', '{}'::jsonb, true)
        RETURNING id
      `, "live");
      const deleted = first(await db<{ id: string }[]>`
        INSERT INTO pedal_catalog (name, brand, description, extras, is_editable, deleted_at)
        VALUES (${deletedName}, NULL, NULL, '{}'::jsonb, true, NOW())
        RETURNING id
      `, "deleted");
      const boss = first(await db<{ id: string }[]>`
        INSERT INTO pedal_catalog (name, brand, description, extras, is_editable)
        VALUES (${bossName}, 'Boss', NULL, '{}'::jsonb, true)
        RETURNING id
      `, "boss");

      await db.unsafe(sql);

      const liveRow = first(await db<
        { brand: string; description: unknown; extras: unknown; is_editable: boolean }[]
      >`SELECT brand, description, extras, is_editable FROM pedal_catalog WHERE id = ${live!.id}`, "liveRow");
      expect(liveRow!.brand).toBe("Valeton");
      expect(liveRow!.description).toBe("legacy");
      expect(liveRow!.extras).toEqual({});
      expect(liveRow!.is_editable).toBe(true);

      const deletedRow = first(await db<
        { brand: string; description: unknown; extras: unknown; is_editable: boolean }[]
      >`SELECT brand, description, extras, is_editable FROM pedal_catalog WHERE id = ${deleted!.id}`, "deletedRow");
      expect(deletedRow!.brand).toBe("Valeton");
      expect(deletedRow!.description).toBeNull();
      expect(deletedRow!.extras).toEqual({});
      expect(deletedRow!.is_editable).toBe(true);

      await db.unsafe(sql);

      const bossRow = first(await db<{ brand: string }[]>`
        SELECT brand FROM pedal_catalog WHERE id = ${boss!.id}
      `, "bossRow");
      expect(bossRow!.brand).toBe("Boss");
    } finally {
      await db.unsafe(sql);
    }
  });

  test("0011 turns string configs into objects, keeps updated_at, and re-runs", async () => {
    const db = getDb();
    const sql = await readFile(
      path.join(import.meta.dir, "migrations", "0011_song_pedal_config_object.sql"),
      "utf8",
    );
    const song = await insertSong(db);
    const owner = first(await db<{ user_id: string }[]>`SELECT user_id FROM songs WHERE id = ${song.id}`, "owner");
    const pedal = first(await db<{ id: string }[]>`
      INSERT INTO pedal_catalog (name, brand) VALUES (${`cfg-${crypto.randomUUID()}`}, 'Test Brand')
      RETURNING id
    `, "pedal");

    await db`ALTER TABLE song_pedal_configs DROP CONSTRAINT IF EXISTS song_pedal_configs_config_is_object`;
    try {
      const liveText = JSON.stringify({ gain: 3, mode: "A" });
      const deletedText = JSON.stringify({ boost: true });
      const live = first(await db<{ id: string }[]>`
        INSERT INTO song_pedal_configs (song_id, user_id, pedal_catalog_id, label, config, updated_at)
        VALUES (${song.id}, ${owner!.user_id}, ${pedal!.id}, 'Legacy', to_jsonb(${liveText}::text), '2020-01-01T00:00:00Z')
        RETURNING id
      `, "live");
      const deleted = first(await db<{ id: string }[]>`
        INSERT INTO song_pedal_configs (song_id, user_id, pedal_catalog_id, label, config, updated_at, deleted_at)
        VALUES (${song.id}, ${owner!.user_id}, ${pedal!.id}, 'Gone', to_jsonb(${deletedText}::text), '2020-01-01T00:00:00Z', NOW())
        RETURNING id
      `, "deleted");

      await db.unsafe(sql);
      await db.unsafe(sql);

      const liveRow = first(await db<{ type: string; config: unknown; updated_at: Date }[]>`
        SELECT jsonb_typeof(config) AS type, config, updated_at
        FROM song_pedal_configs WHERE id = ${live!.id}
      `, "liveRow");
      expect(liveRow!.type).toBe("object");
      expect(liveRow!.config).toEqual({ gain: 3, mode: "A" });
      expect(liveRow!.updated_at.getTime()).toBe(Date.parse("2020-01-01T00:00:00Z"));

      const deletedRow = first(await db<{ type: string; config: unknown }[]>`
        SELECT jsonb_typeof(config) AS type, config
        FROM song_pedal_configs WHERE id = ${deleted!.id}
      `, "deletedRow");
      expect(deletedRow!.type).toBe("object");
      expect(deletedRow!.config).toEqual({ boost: true });

      const constraint = first(await db<{ conname: string }[]>`
        SELECT conname FROM pg_constraint WHERE conname = 'song_pedal_configs_config_is_object'
      `, "constraint");
      expect(constraint!.conname).toBe("song_pedal_configs_config_is_object");

      const rejected = await captureError(
        db`
          INSERT INTO song_pedal_configs (song_id, user_id, pedal_catalog_id, label, config)
          VALUES (${song.id}, ${owner!.user_id}, ${pedal!.id}, 'Raw', to_jsonb(${JSON.stringify({ gain: 1 })}::text))
        `,
      );
      expect(sqlState(rejected)).toBe("23514");
    } finally {
      await db.unsafe(sql);
    }
  });

  test("a failing migration file is not recorded as applied (R5)", async () => {
    const db = getDb();
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "migrate-test-"));
    const brokenFilename = "9999_broken.sql";
    await writeFile(path.join(tmpDir, brokenFilename), "SELECT * FROM this_table_does_not_exist;");

    await expect(migrate(tmpDir)).rejects.toThrow();

    const [row] = await db<{ filename: string }[]>`
      SELECT filename FROM schema_migrations WHERE filename = ${brokenFilename}
    `;
    expect(row).toBeUndefined();

    await rm(tmpDir, { recursive: true, force: true });
  });
});
