// Talks to the self-hosted Flagsmith Admin API (needs the organisation admin key).
// Used by the seed script and by Sentinel to change flags.
import 'dotenv/config';
const BASE = process.env.FLAGSMITH_API_URL.replace(/\/?$/, '/');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Reads, updates and deletes are safe to repeat, so they get one retry on a hiccup.
// Creates (POST) are NEVER retried automatically: if the first one is only slow, a second
// one at the same time makes Flagsmith store a duplicate (seen in testing: two overrides
// for one shop, after which updates fail with a server error).
export async function admin(method, path, body, attempt = 1) {
  const canRetry = method !== 'POST' && attempt < 2;
  let res;
  try {
    res = await fetch(BASE + path.replace(/^\//, ''), {
      method,
      headers: { Authorization: `Api-Key ${process.env.FLAGSMITH_ADMIN_KEY}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000),
    });
  } catch (e) {
    // Network hiccup or timeout (a busy laptop): try once more.
    if (canRetry) { await sleep(400 * attempt); return admin(method, path, body, attempt + 1); }
    throw new Error(`${method} ${path} -> ${e.message}`);
  }
  if (res.status >= 500 && canRetry) { await sleep(400 * attempt); return admin(method, path, body, attempt + 1); }
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${typeof data === 'string' ? data.slice(0, 300) : JSON.stringify(data)}`);
  return data;
}
export const list = async (path) => { const d = await admin('GET', path); return Array.isArray(d) ? d : d.results; };

// ---------- Defence levels ----------
// Each shop is a Flagsmith identity with ONE permanent identity override of defence_level.
// prepareShops() makes sure it exists (once, at startup); after that a level change is only
// ever an update of that override, never a create, so retries are always safe.
const ENV_KEY = () => process.env.FLAGSMITH_CLIENT_KEY; // Admin API addresses an environment by this key

// IDs that never change are looked up once and remembered. On a slow laptop each
// Flagsmith call can take ~0.3s, so this keeps a level change to a single call.
const features = new Map();   // flag name -> feature
const identities = new Map(); // shopId -> identity
const envStates = new Map();  // flag name -> environment feature state id
const overrides = new Map();  // shopId -> id of its defence_level override

// Changes for the same shop run one after another, never at the same time.
const queues = new Map();
function oneAtATime(key, fn) {
  const next = (queues.get(key) || Promise.resolve()).catch(() => {}).then(fn);
  queues.set(key, next);
  return next;
}

async function findFeature(name) {
  if (!features.has(name)) {
    for (const p of await list('projects/')) {
      for (const f of await list(`projects/${p.id}/features/?page_size=999`)) features.set(f.name, f);
    }
  }
  const f = features.get(name);
  if (!f) throw new Error(`Feature ${name} not found`);
  return f;
}

async function findIdentity(shopId) {
  if (!identities.has(shopId)) {
    const found = (await list(`environments/${ENV_KEY()}/identities/?q=${encodeURIComponent(shopId)}`)).find((i) => i.identifier === shopId);
    identities.set(shopId, found || (await admin('POST', `environments/${ENV_KEY()}/identities/`, { identifier: shopId })));
  }
  return identities.get(shopId);
}

// Make sure the shop has exactly one defence_level override and remember its id.
async function ensureOverride(shopId) {
  const [feature, identity] = await Promise.all([findFeature('defence_level'), findIdentity(shopId)]);
  const base = `environments/${ENV_KEY()}/identities/${identity.id}/featurestates/`;
  let mine = (await list(base)).filter((st) => st.feature === feature.id);
  for (const extra of mine.slice(1)) await admin('DELETE', `${base}${extra.id}/`).catch(() => {}); // remove duplicates
  if (!mine.length) {
    try {
      await admin('POST', base, { feature: feature.id, enabled: true, feature_state_value: 0 });
    } catch (e) {
      if (!/-> 400/.test(e.message)) throw e; // 400 = it already exists, which is fine
    }
    mine = (await list(base)).filter((st) => st.feature === feature.id);
  }
  if (!mine.length) throw new Error(`No defence_level override for ${shopId}`);
  overrides.set(shopId, { base, id: mine[0].id });
  return overrides.get(shopId);
}

// Run once at startup (and by the seed script), one shop at a time.
export async function prepareShops(shopIds) {
  for (const id of shopIds) await oneAtATime(id, () => ensureOverride(id));
}

export function setShopLevel(shopId, level) {
  return oneAtATime(shopId, async () => {
    const o = overrides.get(shopId) || (await ensureOverride(shopId));
    try {
      await admin('PATCH', `${o.base}${o.id}/`, { enabled: true, feature_state_value: level });
    } catch (e) {
      // Changed by hand in the Flagsmith dashboard? Look it up again and update once more.
      if (!/-> (400|404)/.test(e.message)) throw e;
      overrides.delete(shopId);
      identities.delete(shopId);
      const fresh = await ensureOverride(shopId);
      await admin('PATCH', `${fresh.base}${fresh.id}/`, { enabled: true, feature_state_value: level });
    }
  });
}

// ---------- Environment-wide flags (experiment, kill switch, policy) ----------
async function envStateId(name) {
  if (!envStates.has(name)) {
    const feature = await findFeature(name);
    const states = await list(`environments/${ENV_KEY()}/featurestates/?feature=${feature.id}`);
    envStates.set(name, states.find((st) => !st.feature_segment && !st.identity).id);
  }
  return envStates.get(name);
}

async function patchEnvFlag(name, body) {
  try {
    await admin('PATCH', `environments/${ENV_KEY()}/featurestates/${await envStateId(name)}/`, body);
  } catch (e) {
    if (!/-> (400|404)/.test(e.message)) throw e;
    envStates.delete(name);
    features.clear();
    await admin('PATCH', `environments/${ENV_KEY()}/featurestates/${await envStateId(name)}/`, body);
  }
}

export const setFeatureEnabled = (name, enabled) => patchEnvFlag(name, { enabled });
export const setFeatureValue = (name, value) => patchEnvFlag(name, { feature_state_value: value });
