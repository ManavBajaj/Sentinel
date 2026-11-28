// Talks to the self-hosted Flagsmith Admin API (needs the organisation admin key).
// Used by the seed script and by Sentinel to change flags.
import 'dotenv/config';
const BASE = process.env.FLAGSMITH_API_URL.replace(/\/?$/, '/');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function admin(method, path, body, attempt = 1) {
  let res;
  try {
    res = await fetch(BASE + path.replace(/^\//, ''), {
      method,
      headers: { Authorization: `Api-Key ${process.env.FLAGSMITH_ADMIN_KEY}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    // Network hiccup or timeout (a busy laptop): try again a couple of times.
    if (attempt < 3) { await sleep(400 * attempt); return admin(method, path, body, attempt + 1); }
    throw new Error(`${method} ${path} -> ${e.message}`);
  }
  if (res.status >= 500 && attempt < 3) { await sleep(400 * attempt); return admin(method, path, body, attempt + 1); }
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${typeof data === 'string' ? data.slice(0, 300) : JSON.stringify(data)}`);
  return data;
}
export const list = async (path) => { const d = await admin('GET', path); return Array.isArray(d) ? d : d.results; };

// ---------- Defence levels (used by tests now, by Sentinel later) ----------
// Each shop is a Flagsmith identity. A shop's own level is an "identity override"
// of the defence_level flag; level 0 = no override (everyone's default).
const ENV_KEY = () => process.env.FLAGSMITH_CLIENT_KEY; // Admin API addresses an environment by this key

async function findFeature(name) {
  const projects = await list('projects/');
  for (const p of projects) {
    const f = (await list(`projects/${p.id}/features/?page_size=999`)).find((x) => x.name === name);
    if (f) return f;
  }
  throw new Error(`Feature ${name} not found`);
}

async function findIdentity(shopId) {
  const found = (await list(`environments/${ENV_KEY()}/identities/?q=${encodeURIComponent(shopId)}`)).find((i) => i.identifier === shopId);
  if (found) return found;
  return admin('POST', `environments/${ENV_KEY()}/identities/`, { identifier: shopId });
}

export async function setShopLevel(shopId, level) {
  const [feature, identity] = await Promise.all([findFeature('defence_level'), findIdentity(shopId)]);
  const base = `environments/${ENV_KEY()}/identities/${identity.id}/featurestates/`;
  const existing = (await list(base)).find((s) => s.feature === feature.id);
  if (level === 0) {
    if (existing) await admin('DELETE', `${base}${existing.id}/`);
    return;
  }
  if (existing) await admin('PATCH', `${base}${existing.id}/`, { enabled: true, feature_state_value: level });
  else await admin('POST', base, { feature: feature.id, enabled: true, feature_state_value: level });
}

// ---------- Environment-wide flags (experiment, kill switch, policy) ----------
async function envFeatureState(name) {
  const feature = await findFeature(name);
  const states = await list(`environments/${ENV_KEY()}/featurestates/?feature=${feature.id}`);
  return states.find((s) => !s.feature_segment && !s.identity);
}

export async function setFeatureEnabled(name, enabled) {
  const state = await envFeatureState(name);
  await admin('PATCH', `environments/${ENV_KEY()}/featurestates/${state.id}/`, { enabled });
}

export async function setFeatureValue(name, value) {
  const state = await envFeatureState(name);
  await admin('PATCH', `environments/${ENV_KEY()}/featurestates/${state.id}/`, { feature_state_value: value });
}
