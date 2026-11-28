import 'dotenv/config';
const BASE = process.env.FLAGSMITH_API_URL.replace(/\/?$/, '/');
export async function admin(method, path, body) {
  const res = await fetch(BASE + path.replace(/^\//, ''), {
    method,
    headers: { Authorization: `Api-Key ${process.env.FLAGSMITH_ADMIN_KEY}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${typeof data === 'string' ? data.slice(0, 300) : JSON.stringify(data)}`);
  return data;
}
export const list = async (path) => { const d = await admin('GET', path); return Array.isArray(d) ? d : d.results; };
