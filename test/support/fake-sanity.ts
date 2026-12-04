/**
 * An in-memory stand-in for the Sanity write client, with real revision checks: a patch with a stale
 * `ifRevisionId` fails with 409, like the API. Reads and commits yield to the event loop, so parallel
 * callers genuinely interleave and race the way serverless requests do.
 */

type Doc = Record<string, unknown> & { _id: string; _rev: string };

const tick = () => new Promise((resolve) => setTimeout(resolve, Math.random() * 3));

export function createFakeSanity() {
  const docs = new Map<string, Doc>();
  let revision = 0;
  const nextRev = () => `rev${++revision}`;

  const client = {
    docs,
    async createIfNotExists(doc: Record<string, unknown> & { _id: string }) {
      await tick();
      if (!docs.has(doc._id)) docs.set(doc._id, { ...doc, _rev: nextRev() });
      return docs.get(doc._id);
    },
    async create(doc: Record<string, unknown> & { _id: string }) {
      await tick();
      if (docs.has(doc._id)) throw Object.assign(new Error("exists"), { statusCode: 409 });
      docs.set(doc._id, { ...doc, _rev: nextRev() });
      return docs.get(doc._id);
    },
    async delete(id: string) {
      docs.delete(id);
    },
    /** Returns the whole document named by `$id`: tests only use id lookups. */
    async fetch(_query: string, params: { id?: string } = {}) {
      await tick();
      const doc = params.id ? docs.get(params.id) : undefined;
      return doc ? structuredClone(doc) : null;
    },
    patch(id: string) {
      let expected: string | null = null;
      const ops: ((doc: Doc) => void)[] = [];
      const builder = {
        ifRevisionId(rev: string) {
          expected = rev;
          return builder;
        },
        set(values: Record<string, unknown>) {
          ops.push((doc) => Object.assign(doc, values));
          return builder;
        },
        inc(values: Record<string, number>) {
          ops.push((doc) => {
            for (const [key, by] of Object.entries(values)) doc[key] = ((doc[key] as number) ?? 0) + by;
          });
          return builder;
        },
        unset(keys: string[]) {
          ops.push((doc) => keys.forEach((key) => delete doc[key]));
          return builder;
        },
        async commit() {
          await tick();
          const doc = docs.get(id);
          if (!doc) throw Object.assign(new Error("not found"), { statusCode: 404 });
          if (expected !== null && expected !== doc._rev) throw Object.assign(new Error("conflict"), { statusCode: 409 });
          ops.forEach((op) => op(doc));
          doc._rev = nextRev();
          return doc;
        },
      };
      return builder;
    },
  };
  return client;
}

export type FakeSanity = ReturnType<typeof createFakeSanity>;
