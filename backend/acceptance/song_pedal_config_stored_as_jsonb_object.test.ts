import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getDb } from "../src/db/client";
import { issueToken } from "../src/auth/jwt";
import app from "../src/index";

const MIGRATION = path.join(
  import.meta.dir,
  "..",
  "src",
  "db",
  "migrations",
  "0011_song_pedal_config_object.sql",
);
const CONSTRAINT = "song_pedal_configs_config_is_object";

async function seedOwner(): Promise<{ userId: string; token: string; songId: string; pedalId: string }> {
  const db = getDb();
  const email = `acc-spc-${crypto.randomUUID()}@example.com`;
  const [user] = await db<{ id: string }[]>`
    INSERT INTO users (email, password_hash) VALUES (${email}, 'x') RETURNING id
  `;
  const token = await issueToken(user!.id, "free");
  const [song] = await db<{ id: string }[]>`
    INSERT INTO songs (user_id, name) VALUES (${user!.id}, 'Acceptance Song') RETURNING id
  `;
  // zero-parameter pedal: free-form config, any JSON object is accepted
  const [pedal] = await db<{ id: string }[]>`
    INSERT INTO pedal_catalog (name, brand, reference_image_key)
    VALUES (${`acc-pedal-${crypto.randomUUID()}`}, 'Test Brand', NULL) RETURNING id
  `;
  return { userId: user!.id, token, songId: song!.id, pedalId: pedal!.id };
}

function call(method: string, url: string, token: string, body?: unknown): Promise<Response> {
  return Promise.resolve(
    app.request(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

async function stored(configId: string): Promise<{ type: string; text: string; updatedAt: Date }> {
  const [row] = await getDb()<{ type: string; text: string; updated_at: Date }[]>`
    SELECT jsonb_typeof(config) AS type, config::text AS text, updated_at
    FROM song_pedal_configs WHERE id = ${configId}
  `;
  return { type: row!.type, text: row!.text, updatedAt: new Date(row!.updated_at) };
}

async function postConfig(token: string, songId: string, pedalId: string, config?: unknown): Promise<string> {
  const body: Record<string, unknown> = { pedal_catalog_id: pedalId, label: "Lead" };
  if (config !== undefined) body.config = config;
  const res = await call("POST", `/songs/${songId}/pedals`, token, body);
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

describe("song pedal config is stored as a jsonb object", () => {
  test("POST stores config as a jsonb object whose keys SQL can read", async () => {
    const { token, songId, pedalId } = await seedOwner();
    const id = await postConfig(token, songId, pedalId, { gain: 7, mode: "B" });
    const row = await stored(id);
    expect(row.type).toBe("object");
    const [keyRow] = await getDb()<{ gain: string }[]>`
      SELECT config->>'gain' AS gain FROM song_pedal_configs WHERE id = ${id}
    `;
    expect(keyRow!.gain).toBe("7");
  });

  test("POST with config omitted stores the empty object", async () => {
    const { token, songId, pedalId } = await seedOwner();
    const id = await postConfig(token, songId, pedalId);
    const row = await stored(id);
    expect(row.type).toBe("object");
    expect(JSON.parse(row.text)).toEqual({});
  });

  test("POST with a non-object config is a 400, not a 500", async () => {
    const { token, songId, pedalId } = await seedOwner();
    for (const config of ["x", 1, true, [1], null]) {
      const res = await call("POST", `/songs/${songId}/pedals`, token, {
        pedal_catalog_id: pedalId,
        label: "Lead",
        config,
      });
      expect(res.status).toBe(400);
    }
  });

  test("the table rejects a config stored as a jsonb string", async () => {
    const { userId, songId, pedalId } = await seedOwner();
    const asString = JSON.stringify({ gain: 1 });
    let rejected = false;
    try {
      await getDb()`
        INSERT INTO song_pedal_configs (song_id, user_id, pedal_catalog_id, label, config)
        VALUES (${songId}, ${userId}, ${pedalId}, 'Raw', to_jsonb(${asString}::text))
      `;
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(true);
  });

  test("the migration turns existing string rows (live and soft-deleted) into objects, keeps updated_at, and re-runs", async () => {
    const db = getDb();
    const sql = await readFile(MIGRATION, "utf8");
    const { userId, songId, pedalId } = await seedOwner();

    await db.unsafe(`ALTER TABLE song_pedal_configs DROP CONSTRAINT IF EXISTS ${CONSTRAINT}`);
    const liveText = JSON.stringify({ gain: 3, mode: "A" });
    const deletedText = JSON.stringify({ boost: true });
    const [live] = await db<{ id: string }[]>`
      INSERT INTO song_pedal_configs (song_id, user_id, pedal_catalog_id, label, config, updated_at)
      VALUES (${songId}, ${userId}, ${pedalId}, 'Legacy', to_jsonb(${liveText}::text), '2020-01-01T00:00:00Z')
      RETURNING id
    `;
    const [deleted] = await db<{ id: string }[]>`
      INSERT INTO song_pedal_configs (song_id, user_id, pedal_catalog_id, label, config, updated_at, deleted_at)
      VALUES (${songId}, ${userId}, ${pedalId}, 'Gone', to_jsonb(${deletedText}::text), '2020-01-01T00:00:00Z', NOW())
      RETURNING id
    `;
    expect((await stored(live!.id)).type).toBe("string");

    await db.begin(async (tx) => {
      await tx.unsafe(sql);
    });
    await db.begin(async (tx) => {
      await tx.unsafe(sql);
    });

    const liveRow = await stored(live!.id);
    expect(liveRow.type).toBe("object");
    expect(JSON.parse(liveRow.text)).toEqual({ gain: 3, mode: "A" });
    expect(liveRow.updatedAt.toISOString()).toBe("2020-01-01T00:00:00.000Z");

    const deletedRow = await stored(deleted!.id);
    expect(deletedRow.type).toBe("object");
    expect(JSON.parse(deletedRow.text)).toEqual({ boost: true });

    const [constraint] = await db<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM pg_constraint WHERE conname = ${CONSTRAINT}
    `;
    expect(constraint!.n).toBe(1);

    const [leftover] = await db<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM song_pedal_configs WHERE jsonb_typeof(config) <> 'object'
    `;
    expect(leftover!.n).toBe(0);
  });

  test("PATCHing the same row twice applies both merges and keeps an object", async () => {
    const { token, songId, pedalId } = await seedOwner();
    const id = await postConfig(token, songId, pedalId, { gain: 1, mode: "A" });

    const first = await call("PATCH", `/songs/${songId}/pedals/${id}`, token, { config: { gain: 4 } });
    expect(first.status).toBe(200);
    const second = await call("PATCH", `/songs/${songId}/pedals/${id}`, token, { config: { mode: "B", extra: 1 } });
    expect(second.status).toBe(200);
    expect(((await second.json()) as { config: unknown }).config).toEqual({ gain: 4, mode: "B", extra: 1 });

    const row = await stored(id);
    expect(row.type).toBe("object");
    expect(JSON.parse(row.text)).toEqual({ gain: 4, mode: "B", extra: 1 });
  });

  test("a {} PATCH keeps the config and moves updatedAt forward", async () => {
    const { token, songId, pedalId } = await seedOwner();
    const id = await postConfig(token, songId, pedalId, { gain: 2 });
    await getDb()`UPDATE song_pedal_configs SET updated_at = '2020-01-01T00:00:00Z' WHERE id = ${id}`;

    const res = await call("PATCH", `/songs/${songId}/pedals/${id}`, token, { config: {} });
    expect(res.status).toBe(200);
    const dto = (await res.json()) as { config: unknown; updatedAt: string };
    expect(dto.config).toEqual({ gain: 2 });
    expect(new Date(dto.updatedAt).getTime()).toBeGreaterThan(Date.parse("2020-01-01T00:00:00Z"));
    expect((await stored(id)).updatedAt.getTime()).toBeGreaterThan(Date.parse("2020-01-01T00:00:00Z"));
  });

  test("concurrent PATCHes on different keys of a POSTed row both land", async () => {
    const { token, songId, pedalId } = await seedOwner();
    const id = await postConfig(token, songId, pedalId, { a: 0, b: 0 });

    const results = await Promise.all([
      call("PATCH", `/songs/${songId}/pedals/${id}`, token, { config: { a: 1 } }),
      call("PATCH", `/songs/${songId}/pedals/${id}`, token, { config: { b: 2 } }),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);

    const row = await stored(id);
    expect(row.type).toBe("object");
    expect(JSON.parse(row.text)).toEqual({ a: 1, b: 2 });
  });

  test("another user's PATCH on the row is a 404 and the row is untouched", async () => {
    const owner = await seedOwner();
    const other = await seedOwner();
    const id = await postConfig(owner.token, owner.songId, owner.pedalId, { gain: 5 });
    const before = await stored(id);

    const res = await call("PATCH", `/songs/${owner.songId}/pedals/${id}`, other.token, { config: { gain: 9 } });
    expect(res.status).toBe(404);
    const after = await stored(id);
    expect(after.text).toBe(before.text);
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
  });
});
