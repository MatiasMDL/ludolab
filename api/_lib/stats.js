import { diaAR } from "./util.js";
import { redis, pipeline, toObj } from "./db.js";

/* Contadores para el embudo del panel (visitas → inicios de pago → compras).
   stats:<AAAA-MM-DD> (día de Argentina) es un hash con campos como:
     visita:<slug>    cada vez que se abre la página de venta de ese ebook (o "portal" = la home)
     persona:<slug>   la primera visita del día de ese navegador a esa página
     checkout:<slug>  cada vez que alguien pone su mail y toca "comprar" (se crea el pedido)
     agregado:<slug>  de esos, cuántos marcaron la casilla del agregado
   stats:desde        cuándo empezamos a contar visitas
   Los inicios de pago anteriores a este contador se recuperan una vez de los pedidos guardados (duran 120 días). */

const KEY = (d) => `stats:${d}`;
const TTL = 60 * 60 * 24 * 800;

export async function contar(campos, fecha) {
  const key = KEY(diaAR(fecha));
  const cmds = Object.entries(campos).filter(([, n]) => n).map(([c, n]) => ["HINCRBY", key, c, n]);
  if (!cmds.length) return;
  await pipeline([...cmds, ["EXPIRE", key, TTL]]);
}

// Una sola vez: cuenta los inicios de pago que ya estaban guardados como pedidos antes de que existiera el contador.
async function recuperarPedidosViejos() {
  if ((await redis("SET", "stats:pedidos-recuperados", Date.now(), "NX")) !== "OK") return;
  const corte = Number(await redis("GET", "stats:pedidos-recuperados"));
  const porDia = {};
  let cursor = "0", vueltas = 0;
  do {
    const [next, keys] = await redis("SCAN", cursor, "MATCH", "order:*", "COUNT", 500);
    cursor = next;
    if (keys.length) {
      const rows = await pipeline(keys.map((k) => ["HMGET", k, "slug", "complemento", "creado"]));
      for (const [slug, comp, creado] of rows) {
        const t = Date.parse(creado || "");
        if (!slug || !t || t >= corte) continue;
        const d = (porDia[diaAR(t)] ||= {});
        d[`checkout:${slug}`] = (d[`checkout:${slug}`] || 0) + 1;
        if (comp) d[`agregado:${slug}`] = (d[`agregado:${slug}`] || 0) + 1;
      }
    }
  } while (cursor !== "0" && ++vueltas < 400);
  const cmds = Object.entries(porDia).flatMap(([d, campos]) => [...Object.entries(campos).map(([c, n]) => ["HINCRBY", KEY(d), c, n]), ["EXPIRE", KEY(d), TTL]]);
  for (let i = 0; i < cmds.length; i += 400) await pipeline(cmds.slice(i, i + 400));
}

// Los últimos `dias` días: [{dia, campos...}] (del más viejo al más nuevo)
export async function embudo(dias = 120) {
  await recuperarPedidosViejos().catch((e) => console.error("Recuperar pedidos:", e.message));
  const hoy = Date.now(), lista = [];
  for (let i = dias - 1; i >= 0; i--) lista.push(diaAR(hoy - i * 86400e3));
  const rows = await pipeline(lista.map((d) => ["HGETALL", KEY(d)]));
  const desde = await redis("GET", "stats:desde");
  return {
    desde: desde ? new Date(Number(desde)).toISOString() : null,
    dias: lista.map((d, i) => ({ dia: d, ...Object.fromEntries(Object.entries(toObj(rows[i]) || {}).map(([k, v]) => [k, Number(v)])) })),
  };
}
