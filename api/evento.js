import { body, clientIp } from "./_lib/util.js";
import { hasDb, rateLimit, redis } from "./_lib/db.js";
import { producto } from "./_lib/catalogo.js";
import { contar } from "./_lib/stats.js";

// POST /api/evento {s: slug, u: 1}  — lo manda /assets/ev.js al abrir una página de venta (para el embudo del panel)
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST" || !hasDb()) return res.status(204).end();
  try {
    const b = body(req);
    const slug = String(b.s || "");
    if (slug !== "portal" && !producto(slug)) return res.status(204).end();
    if (/bot|crawl|spider|facebookexternalhit|preview/i.test(req.headers["user-agent"] || "")) return res.status(204).end();
    if (!(await rateLimit(`rl:ev:${clientIp(req)}`, 120, 3600))) return res.status(204).end();
    await redis("SET", "stats:desde", Date.now(), "NX");
    await contar({ [`visita:${slug}`]: 1, [`persona:${slug}`]: b.u ? 1 : 0 });
  } catch (e) { console.error("evento:", e.message); }
  return res.status(204).end();
}
