import { SITE, esc, randomToken, clean } from "./util.js";
import { redis, pipeline, hgetall, hset, toObj, once } from "./db.js";
import { producto } from "./catalogo.js";
import { sendEmail } from "./mail.js";
import { ebookLink } from "./ventas.js";

/* Reseñas de compradores
   - Unos días después de cada compra (RESENAS_DIAS, 5 por defecto) sale un mail con un link único /resena/<token>.
   - La reseña queda "pendiente" hasta que la dueña la aprueba en /admin. Solo las aprobadas se ven en las landings.
   Claves en la base:
     purchase:<pid>       campos resena_token, resena_pedida (fecha del mail), resena_mail_error
     resena-token:<tok>   → pid
     resena:<pid>         {pid, slug, nombre, ciudad, estrellas, texto, fecha, estado: pendiente|aprobada|oculta}
     resenas              zset de todas (por fecha)
     resenas:ok:<slug>    zset de las aprobadas de ese ebook
     resenas:desde        desde qué fecha el envío automático manda mails (se fija la primera vez que corre) */

export const DIAS = () => Math.max(1, Number(process.env.RESENAS_DIAS || 5));
export const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
export const resenaLink = (tok, estrellas) => `${SITE()}/resena/${tok}${estrellas ? `?e=${estrellas}` : ""}`;

export async function tokenDe(purchase) {
  if (purchase.resena_token) return purchase.resena_token;
  const tok = randomToken(18);
  await redis("HSETNX", `purchase:${purchase.payment_id}`, "resena_token", tok);
  const real = await redis("HGET", `purchase:${purchase.payment_id}`, "resena_token");
  await redis("SET", `resena-token:${real}`, purchase.payment_id);
  return real;
}

export async function compraPorToken(tok) {
  if (!TOKEN_RE.test(String(tok || ""))) return null;
  const pid = await redis("GET", `resena-token:${tok}`);
  return pid ? hgetall(`purchase:${pid}`) : null;
}

/* ---------- El mail ---------- */
export function resenaMail(prod, tok, ebookUrl) {
  const titulo = prod?.titulo || "tu ebook";
  const subject = `¿Qué tal les fue con ${titulo}?`;
  const estrellas = [1, 2, 3, 4, 5].map((n) =>
    `<a href="${resenaLink(tok, n)}" title="${n} de 5" style="text-decoration:none;color:#F2A900;font-size:38px;line-height:1;padding:0 3px">★</a>`).join("");
  const html = `
<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:auto;color:#18181B;font-size:16px;line-height:1.5">
  <p style="font-size:13px;color:#56565E;letter-spacing:.08em;text-transform:uppercase;margin:0 0 6px">LudoLab Ebooks</p>
  <h1 style="font-size:26px;margin:0 0 14px">¿Qué tal les fue?</h1>
  <p style="margin:0 0 14px">Hace unos días te llevaste <b>${esc(titulo)}</b> y nos encantaría saber cómo les fue jugando.</p>
  <p style="margin:0 0 22px">¿Nos regalás un minuto? Tu opinión ayuda a otras familias a animarse, y a nosotros a seguir creando juegos.</p>
  <p style="margin:0 0 6px;text-align:center;font-weight:bold">Tocá las estrellas:</p>
  <p style="margin:0 0 22px;text-align:center;white-space:nowrap">${estrellas}</p>
  <p style="margin:0 0 22px;text-align:center">
    <a href="${resenaLink(tok)}" style="display:block;background:#DA3229;color:#ffffff;padding:18px 20px;border-radius:999px;text-decoration:none;font-weight:bold;font-size:18px">⭐ DEJAR MI RESEÑA</a>
  </p>
  <p style="margin:0 0 18px;padding:12px 14px;background:#F0ECE5;border-radius:12px;font-size:15px">Si algo no te gustó o no te funcionó, contanos igual en la reseña o escribinos por Instagram a <a href="https://instagram.com/ludolab.ar" style="color:#2350C2">@ludolab.ar</a> y lo resolvemos.</p>
  ${ebookUrl ? `<p style="margin:0 0 18px;font-size:14px;color:#56565E">¿Querés volver a abrir tu ebook? <a href="${ebookUrl}" style="color:#2350C2">Está acá</a>.</p>` : ""}
  <p style="margin:0 0 18px;font-size:13px;color:#56565E">Es el único mail que te mandamos sobre esto.</p>
  <p style="margin:0">¡Gracias!<br>LudoLab</p>
</div>`;
  const text = `¿Qué tal les fue?\n\nHace unos días te llevaste ${titulo} y nos encantaría saber cómo les fue jugando. ¿Nos regalás un minuto?\n\nDejá tu reseña acá:\n${resenaLink(tok)}\n\nSi algo no te gustó, contanos igual o escribinos por Instagram a @ludolab.ar.\n\n¡Gracias!\nLudoLab`;
  return { subject, html, text };
}

// Manda el pedido de reseña de una compra, una sola vez. Devuelve "enviado" | "salteado" | "error: ..."
export async function pedirResena(purchase) {
  const pid = purchase.payment_id;
  if (!purchase.email || purchase.resena_pedida) return "salteado";
  if (await redis("EXISTS", `resena:${pid}`)) return "salteado";
  if (!(await once(`resena-pedido:${pid}`))) return "salteado";
  // Si el mismo comprador ya recibió un pedido en los últimos 30 días (compró dos veces), no lo cansamos.
  if (!(await once(`resena-mail:${purchase.email}`, 30 * 86400))) {
    await hset(`purchase:${pid}`, { resena_pedida: "omitido (ya se le pidió por otra compra)" });
    return "salteado";
  }
  const tok = await tokenDe(purchase);
  const { subject, html, text } = resenaMail(producto(purchase.slug), tok, purchase.token ? ebookLink(purchase.token) : "");
  try {
    await sendEmail({ to: purchase.email, subject, html, text });
    await hset(`purchase:${pid}`, { resena_pedida: new Date().toISOString() });
    return "enviado";
  } catch (e) {
    // Liberamos las marcas para que el próximo día lo reintente
    await pipeline([["DEL", `resena-pedido:${pid}`], ["DEL", `resena-mail:${purchase.email}`]]);
    await hset(`purchase:${pid}`, { resena_mail_error: String(e.message || e).slice(0, 200) });
    return "error: " + String(e.message || e).slice(0, 120);
  }
}

const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Compras que ya cumplieron los días y todavía no recibieron el mail.
// anteriores=true: las compras de antes de que existiera el envío automático (botón del panel).
export async function comprasParaPedir({ anteriores = false, limite = 15 } = {}) {
  await redis("SET", "resenas:desde", Date.now(), "NX");
  const desde = Number(await redis("GET", "resenas:desde"));
  const hasta = Date.now() - DIAS() * 86400e3;
  const [min, max] = anteriores ? ["-inf", `(${Math.min(desde, hasta)}`] : [desde, hasta];
  if (!anteriores && hasta < desde) return [];
  const pids = (await redis("ZRANGEBYSCORE", "ventas", min, max)) || [];
  if (!pids.length) return [];
  const rows = (await pipeline(pids.map((p) => ["HGETALL", `purchase:${p}`]))).map(toObj).filter(Boolean);
  return rows.filter((r) => r.email && !r.resena_pedida).slice(0, limite);
}

export async function enviarPendientes(opts) {
  const lista = await comprasParaPedir(opts);
  const out = { enviados: 0, salteados: 0, errores: [] };
  for (const p of lista) {
    const r = await pedirResena(p);
    if (r === "enviado") out.enviados++;
    else if (r === "salteado") out.salteados++;
    else out.errores.push(`${p.payment_id}: ${r}`);
    await pausa(600); // Resend acepta 2 mails por segundo
  }
  out.quedan = Math.max(0, (await comprasParaPedir({ ...opts, limite: 1000 })).length);
  return out;
}

/* ---------- Guardar y leer reseñas ---------- */
const limpiar = (s, max) => String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const limpiarTexto = (s, max) => String(s ?? "").replace(/\r/g, "").replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);

export async function guardarResena(purchase, datos) {
  const estrellas = Math.round(Number(datos.estrellas));
  const nombre = limpiar(datos.nombre, 40), ciudad = limpiar(datos.ciudad, 60), texto = limpiarTexto(datos.texto, 800);
  if (!(estrellas >= 1 && estrellas <= 5)) throw Object.assign(new Error("Elegí de 1 a 5 estrellas."), { status: 400 });
  if (nombre.length < 2) throw Object.assign(new Error("Escribí tu nombre."), { status: 400 });
  if (texto.length < 5) throw Object.assign(new Error("Contanos un poquito más en el comentario."), { status: 400 });
  const pid = purchase.payment_id, ahora = new Date().toISOString();
  const previa = await hgetall(`resena:${pid}`);
  const r = clean({ pid, slug: purchase.slug, email: purchase.email, nombre, ciudad, estrellas, texto,
    fecha: previa?.fecha || ahora, editada: previa ? ahora : undefined, estado: "pendiente" });
  await redis("DEL", `resena:${pid}`);
  await hset(`resena:${pid}`, r);
  await pipeline([["ZADD", "resenas", Date.parse(r.fecha), pid], ["ZREM", `resenas:ok:${purchase.slug}`, pid]]);
  avisarDuena(r).catch((e) => console.error("Aviso reseña:", e.message));
  return r;
}

async function avisarDuena(r) {
  const owner = process.env.OWNER_EMAIL;
  if (!owner) return;
  const titulo = producto(r.slug)?.titulo || r.slug;
  const st = "★".repeat(r.estrellas) + "☆".repeat(5 - r.estrellas);
  await sendEmail({
    to: owner,
    subject: `Nueva reseña ${st} – ${titulo}`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5"><p><b>${esc(r.nombre)}</b>${r.ciudad ? " (" + esc(r.ciudad) + ")" : ""} dejó una reseña de <b>${esc(titulo)}</b>:</p>
<p style="color:#F2A900;font-size:22px;margin:0">${st}</p><p style="white-space:pre-line">${esc(r.texto)}</p>
<p>Para que aparezca en la página, aprobala en <a href="${SITE()}/admin">${SITE().replace(/^https?:\/\//, "")}/admin</a> (sección Reseñas).</p></div>`,
    text: `${r.nombre} dejó una reseña de ${titulo}: ${st}\n\n${r.texto}\n\nAprobala en ${SITE()}/admin`,
  });
}

// "María José Pérez" → "María José P."
export const nombrePublico = (n) => {
  const p = String(n || "").trim().split(/\s+/);
  return p.length > 1 && p[p.length - 1].length > 1 ? p.slice(0, -1).join(" ") + " " + p[p.length - 1][0].toUpperCase() + "." : p.join(" ");
};

let cache = {};
export async function resenasPublicas(slug) {
  const hit = cache[slug];
  if (hit && Date.now() - hit.t < 60e3) return hit.v;
  const pids = (await redis("ZREVRANGE", `resenas:ok:${slug}`, 0, 59)) || [];
  const rows = (await pipeline(pids.map((p) => ["HGETALL", `resena:${p}`]))).map(toObj).filter((r) => r && r.estado === "aprobada");
  const v = rows.map((r) => ({ name: nombrePublico(r.nombre), place: r.ciudad || "", stars: Number(r.estrellas), text: r.texto, fecha: r.fecha.slice(0, 10) }));
  cache[slug] = { t: Date.now(), v };
  return v;
}

export async function todasLasResenas() {
  const pids = (await redis("ZREVRANGE", "resenas", 0, 999)) || [];
  return (await pipeline(pids.map((p) => ["HGETALL", `resena:${p}`]))).map(toObj).filter(Boolean)
    .map((r) => ({ ...r, estrellas: Number(r.estrellas), titulo: producto(r.slug)?.titulo || r.slug }));
}

export async function cambiarEstado(pid, estado) {
  pid = String(pid || "").replace(/\D/g, "");
  const r = await hgetall(`resena:${pid}`);
  if (!r) throw Object.assign(new Error("No encontramos esa reseña"), { status: 404 });
  if (estado === "borrar") {
    await pipeline([["DEL", `resena:${pid}`], ["ZREM", "resenas", pid], ["ZREM", `resenas:ok:${r.slug}`, pid]]);
  } else {
    await redis("HSET", `resena:${pid}`, "estado", estado);
    await redis(...(estado === "aprobada" ? ["ZADD", `resenas:ok:${r.slug}`, Date.parse(r.fecha) || Date.now(), pid] : ["ZREM", `resenas:ok:${r.slug}`, pid]));
  }
  cache = {};
  return { ok: true };
}

// Resumen para el panel: cuántos mails salieron y cuántos faltan
export async function resumenPedidos() {
  await redis("SET", "resenas:desde", Date.now(), "NX"); // la primera vez que se abre el panel o corre el envío diario
  const desde = Number(await redis("GET", "resenas:desde"));
  const anteriores = (await comprasParaPedir({ anteriores: true, limite: 5000 })).length;
  return { dias: DIAS(), desde: new Date(desde).toISOString(), anteriores_sin_pedir: anteriores };
}
