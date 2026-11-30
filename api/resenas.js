import { body, clientIp, safeEqual } from "./_lib/util.js";
import { rateLimit, hgetall } from "./_lib/db.js";
import { producto } from "./_lib/catalogo.js";
import { compraPorToken, guardarResena, resenasPublicas, enviarPendientes } from "./_lib/resenas.js";

// Todo lo de reseñas en una sola función:
//   GET  /api/resenas?slug=dados   → reseñas aprobadas de ese ebook (las muestran las landings)
//   GET  /api/resenas?t=<token>    → datos para la página /resena/<token> (qué ebook, si ya dejó una)
//   POST /api/resenas {t, nombre, ciudad, estrellas, texto}  → guarda la reseña (queda pendiente de aprobación)
//   GET  /api/resenas?cron=1       → envío diario automático de los mails (lo llama Vercel Cron)
export default async function handler(req, res) {
  try {
    if (req.query.cron) {
      const secret = process.env.CRON_SECRET;
      const okCron = secret ? safeEqual(req.headers.authorization || "", `Bearer ${secret}`) : /vercel-cron/i.test(req.headers["user-agent"] || "");
      if (!okCron) return res.status(401).json({ error: "No autorizado" });
      const r = await enviarPendientes({ limite: 25 });
      console.log("Pedidos de reseña:", JSON.stringify(r));
      return res.json(r);
    }

    if (req.method === "GET" && req.query.slug) {
      const slug = String(req.query.slug);
      if (!producto(slug)) return res.json({ resenas: [] });
      return res.json({ resenas: await resenasPublicas(slug) });
    }

    if (req.method === "GET" && req.query.t) {
      const c = await compraPorToken(req.query.t);
      if (!c) return res.status(404).json({ error: "Este link no es válido. Revisá que esté completo." });
      const prod = producto(c.slug), previa = await hgetall(`resena:${c.payment_id}`);
      return res.json({
        ebook: { slug: c.slug, titulo: prod?.titulo || c.slug, tapa: prod?.tapa || "" },
        previa: previa ? { nombre: previa.nombre, ciudad: previa.ciudad || "", estrellas: Number(previa.estrellas), texto: previa.texto } : null,
      });
    }

    if (req.method === "POST") {
      const b = body(req);
      if (!(await rateLimit(`rl:resena:${clientIp(req)}`, 20, 3600))) return res.status(429).json({ error: "Demasiados intentos. Probá en un rato." });
      const c = await compraPorToken(b.t);
      if (!c) return res.status(404).json({ error: "Este link no es válido. Revisá que esté completo." });
      if (!(await rateLimit(`rl:resena:t:${b.t}`, 10, 86400))) return res.status(429).json({ error: "Ya recibimos tu reseña. ¡Gracias!" });
      await guardarResena(c, b);
      return res.json({ ok: true });
    }

    return res.status(400).json({ error: "Pedido inválido" });
  } catch (e) {
    if (!e.status) console.error(e);
    return res.status(e.status || 500).json({ error: e.status ? e.message : "Algo falló. Probá de nuevo en un momento." });
  }
}
