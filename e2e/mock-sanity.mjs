// A local stand-in for the Sanity Content Lake, for end-to-end tests only. It serves the committed
// seed (studio/scripts/seed/seed.ndjson) plus e2e fixtures, evaluates real GROQ with groq-js, and
// applies the mutations the app makes (create, createIfNotExists, patch with ifRevisionID, delete).
// The web app reaches it only when E2E_SANITY_API_HOST points at loopback (sanity/lib/api-host.ts).
//
//   node e2e/mock-sanity.mjs            # listens on E2E_SANITY_PORT, default 4545

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate, parse } from "groq-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.E2E_SANITY_PORT ?? 4545);

const readNdjson = (path) =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));

let revision = 0;
const nextRev = () => `e2e-rev-${++revision}`;

/**
 * The seed points images at remote URLs (`_sanityAsset`) for the importer. Give each a real-looking
 * asset reference instead, so image URLs build exactly as they would against the Content Lake.
 */
function withAssetRefs(value) {
  if (Array.isArray(value)) return value.map(withAssetRefs);
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const [key, inner] of Object.entries(value)) {
    if (key === "_sanityAsset") {
      const hash = createHash("sha1").update(String(inner)).digest("hex");
      out.asset = { _type: "reference", _ref: `image-${hash}-480x360-jpg` };
    } else {
      out[key] = withAssetRefs(inner);
    }
  }
  return out;
}

const now = new Date().toISOString();
const docs = new Map();
for (const doc of [
  ...readNdjson(join(root, "studio/scripts/seed/seed.ndjson")),
  ...readNdjson(join(root, "e2e/fixtures.ndjson")),
]) {
  docs.set(doc._id, { _createdAt: now, _updatedAt: now, ...withAssetRefs(doc), _rev: nextRev() });
}

async function runQuery(query, params) {
  const tree = parse(query, { params });
  const value = await evaluate(tree, { dataset: [...docs.values()], params, timestamp: new Date() });
  return value.get();
}

class Conflict extends Error {}

function applyPatch(patch) {
  const doc = docs.get(patch.id);
  if (!doc) throw Object.assign(new Error(`Document ${patch.id} not found`), { status: 404 });
  if (patch.ifRevisionID && patch.ifRevisionID !== doc._rev) throw new Conflict(`Revision mismatch on ${patch.id}`);
  const next = structuredClone(doc);
  for (const [key, value] of Object.entries(patch.setIfMissing ?? {})) if (next[key] === undefined) next[key] = value;
  for (const [key, value] of Object.entries(patch.set ?? {})) {
    // Only plain field paths: the e2e flows never patch into arrays by key.
    if (/[[\].]/.test(key)) throw Object.assign(new Error(`Unsupported patch path ${key}`), { status: 400 });
    next[key] = value;
  }
  for (const key of patch.unset ?? []) delete next[key];
  for (const [key, by] of Object.entries(patch.inc ?? {})) next[key] = (next[key] ?? 0) + by;
  for (const [key, by] of Object.entries(patch.dec ?? {})) next[key] = (next[key] ?? 0) - by;
  next._rev = nextRev();
  next._updatedAt = new Date().toISOString();
  docs.set(next._id, next);
  return { id: next._id, operation: "update", document: next };
}

function applyMutation(mutation) {
  const [op, body] = Object.entries(mutation)[0];
  const stamp = { _createdAt: new Date().toISOString(), _updatedAt: new Date().toISOString() };
  switch (op) {
    case "create": {
      if (docs.has(body._id)) throw new Conflict(`Document ${body._id} already exists`);
      const doc = { ...stamp, ...body, _rev: nextRev() };
      docs.set(doc._id, doc);
      return { id: doc._id, operation: "create", document: doc };
    }
    case "createIfNotExists": {
      if (!docs.has(body._id)) docs.set(body._id, { ...stamp, ...body, _rev: nextRev() });
      return { id: body._id, operation: "none", document: docs.get(body._id) };
    }
    case "createOrReplace": {
      const doc = { ...stamp, ...body, _rev: nextRev() };
      docs.set(doc._id, doc);
      return { id: doc._id, operation: "update", document: doc };
    }
    case "delete": {
      docs.delete(body.id);
      return { id: body.id, operation: "delete" };
    }
    case "patch":
      return applyPatch(body);
    default:
      throw Object.assign(new Error(`Unsupported mutation ${op}`), { status: 400 });
  }
}

const send = (response, status, body) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
};

const readBody = (request) =>
  new Promise((resolve) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => resolve(text ? JSON.parse(text) : {}));
  });

createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://localhost:${port}`);
  try {
    if (url.pathname === "/health") return send(response, 200, { ok: true, documents: docs.size });

    if (/\/data\/query\//.test(url.pathname)) {
      let query = url.searchParams.get("query");
      let params = {};
      for (const [key, value] of url.searchParams) if (key.startsWith("$")) params[key.slice(1)] = JSON.parse(value);
      if (request.method === "POST") {
        const body = await readBody(request);
        query = body.query;
        params = body.params ?? {};
      }
      if (!query) return send(response, 400, { error: { description: "Missing query" } });
      const result = await runQuery(query, params);
      return send(response, 200, { result, ms: 1 });
    }

    if (/\/data\/mutate\//.test(url.pathname)) {
      const body = await readBody(request);
      const results = (body.mutations ?? []).map(applyMutation);
      return send(response, 200, { transactionId: `e2e-tx-${revision}`, results });
    }

    return send(response, 404, { error: { description: `No route for ${url.pathname}` } });
  } catch (error) {
    const status = error instanceof Conflict ? 409 : (error.status ?? 400);
    return send(response, status, { error: { description: error.message } });
  }
}).listen(port, () => console.log(`mock Sanity on http://localhost:${port} with ${docs.size} documents`));
