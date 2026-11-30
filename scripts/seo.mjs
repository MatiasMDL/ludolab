// Genera todo lo que leen Google y las IAs (ChatGPT, Claude, Perplexity, Gemini) a partir de productos.json
// y de las preguntas frecuentes de cada landing:
//   - robots.txt, sitemap.xml, llms.txt
//   - datos estructurados (JSON-LD) en el <head> de cada landing y de la home
//   - la grilla de ebooks de la home escrita en el HTML (los robots de las IAs no ejecutan JavaScript)
//
// Correrlo después de cambiar precios, textos o agregar un ebook:   node scripts/seo.mjs
// Es idempotente: reemplaza lo que hay entre los marcadores SEO:INICIO / SEO:FIN.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://ludolab.app";
const IG = "https://www.instagram.com/ludolab.ar/";
const HOY = new Date().toISOString().slice(0, 10);

const leer = (f) => readFileSync(join(ROOT, f), "utf8");
const escribir = (f, s) => { writeFileSync(join(ROOT, f), s); console.log("ok", f); };

const { productos } = JSON.parse(leer("productos.json"));
const ebooks = productos.filter((p) => p.activo !== false && p.tipo !== "complemento" && existsSync(join(ROOT, p.slug, "a.html")));

const CAT = { chicos: "Para chicos", grandes: "Para grandes", adultos: "Para grandes", misterio: "Misterio para adultos" };
const ars = (n) => "$" + Number(n).toLocaleString("es-AR");
const sinTags = (s) => s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const jsonld = (obj) => `<script type="application/ld+json">\n${JSON.stringify(obj).replace(/</g, "\\u003c")}\n</script>`;

// Preguntas frecuentes visibles en una página. Las ocultas (hidden) solo cuentan si la garantía está prendida en el CONFIG.
function faqsDe(html) {
  const garantia = /guarantee7days:\s*true/.test(html);
  const out = [];
  for (const m of html.matchAll(/<details([^>]*)>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)) {
    const attrs = m[1];
    if (/\bhidden\b/.test(attrs) && !(garantia && /faq-guarantee/.test(attrs))) continue;
    out.push({ q: sinTags(m[2]), a: sinTags(m[3]) });
  }
  return out;
}
const metaDesc = (html) => sinTags((html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || "");

const ORG = {
  "@type": "Organization",
  "@id": SITE + "/#org",
  name: "LudoLab",
  alternateName: ["LudoLab Ebooks", "Ludo Lab"],
  url: SITE + "/",
  description: "Emprendimiento familiar argentino que hace ebooks de juegos para imprimir y jugar en familia, sin pantallas: juegos con dados, con cartas españolas, escape room de cumpleaños, juegos para las vacaciones y para adultos mayores.",
  areaServed: { "@type": "Country", name: "Argentina" },
  sameAs: [IG],
  contactPoint: { "@type": "ContactPoint", contactType: "customer support", url: SITE + "/contacto", availableLanguage: "es" },
};

function productoLd(p, html) {
  const url = `${SITE}/${p.slug}`;
  const desc = metaDesc(html) || p.subtitulo;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Product",
        "@id": url + "#producto",
        name: p.titulo,
        description: desc,
        image: SITE + p.tapa,
        url,
        brand: { "@type": "Brand", name: "LudoLab" },
        category: "Ebook imprimible (PDF)",
        audience: { "@type": "PeopleAudience", audienceType: p.para_quien },
        offers: {
          "@type": "Offer",
          url,
          price: String(p.precio),
          priceCurrency: "ARS",
          availability: "https://schema.org/InStock",
          itemCondition: "https://schema.org/NewCondition",
          seller: { "@id": SITE + "/#org" },
          areaServed: "AR",
        },
      },
      {
        "@type": "FAQPage",
        "@id": url + "#preguntas",
        mainEntity: faqsDe(html).map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "LudoLab Ebooks", item: SITE + "/" },
          { "@type": "ListItem", position: 2, name: p.titulo, item: url },
        ],
      },
      ORG,
    ],
  };
}

// Inserta (o reemplaza) el bloque SEO justo antes de </head>, y el canonical si falta.
function ponerEnHead(html, bloque, canonical) {
  html = html.replace(/\n?<!-- SEO:INICIO -->[\s\S]*?<!-- SEO:FIN -->/, "");
  if (canonical && !/rel="canonical"/.test(html)) {
    html = html.replace(/(<meta name="description"[^>]*>)/, (m) => `${m}\n<link rel="canonical" href="${canonical}">`);
  }
  return html.replace("</head>", () => `<!-- SEO:INICIO -->\n${bloque}\n<!-- SEO:FIN -->\n</head>`);
}

// ---- Landings
for (const p of ebooks) {
  const f = `${p.slug}/a.html`;
  const html = leer(f);
  escribir(f, ponerEnHead(html, jsonld(productoLd(p, html)), `${SITE}/${p.slug}`));
}
// Variante B de dados: misma página para Google, apunta a /dados
if (existsSync(join(ROOT, "dados/b.html"))) {
  const html = leer("dados/b.html");
  const p = ebooks.find((e) => e.slug === "dados");
  escribir("dados/b.html", ponerEnHead(html, jsonld(productoLd(p, html)), `${SITE}/dados`));
}

// ---- Home
{
  let html = leer("index.html");
  const faqs = faqsDe(html);
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      ORG,
      { "@type": "WebSite", "@id": SITE + "/#web", url: SITE + "/", name: "LudoLab Ebooks", inLanguage: "es-AR", publisher: { "@id": SITE + "/#org" } },
      {
        "@type": "ItemList",
        name: "Ebooks de LudoLab",
        itemListElement: ebooks.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: `${SITE}/${p.slug}`, name: p.titulo })),
      },
      ...(faqs.length ? [{ "@type": "FAQPage", mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) }] : []),
    ],
  };
  html = ponerEnHead(html, jsonld(ld), SITE + "/");
  // Grilla escrita en el HTML; el JavaScript de la página la vuelve a dibujar igual (con filtros).
  const cards = ebooks.map((p) => {
    const off = p.precio_tachado > p.precio ? Math.round((1 - p.precio / p.precio_tachado) * 100) : 0;
    return `<a class="ebook card" href="/${p.slug}"><div class="cover"><img alt="Tapa de ${esc(p.titulo)}" loading="lazy" width="600" height="450" src="${p.tapa}">`
      + `<span class="off"${off ? "" : " hidden"}>${off ? "-" + off + "%" : ""}</span><span class="cat">${CAT[p.categoria] || ""}</span></div>`
      + `<div class="body"><h3>${esc(p.titulo)}</h3><p class="sub">${esc(p.subtitulo || "")}</p><p class="who">${esc(p.para_quien || "")}</p>`
      + `<div class="price"><b>${ars(p.precio)}</b><s>${off ? ars(p.precio_tachado) : ""}</s></div>`
      + `<span class="btn block">Ver más</span><span class="mini">Pago seguro con Mercado Pago</span></div></a>`;
  }).join("\n");
  html = html.replace(/(<div class="grid" id="grid"[^>]*>)[\s\S]*?(<\/div>\s*<p class="empty")/, (_, a, b) => `${a}<!-- SEO:GRILLA (generada por scripts/seo.mjs) -->\n${cards}\n${b}`);
  escribir("index.html", html);
}

// ---- robots.txt
escribir("robots.txt", `# LudoLab: bienvenidos todos los buscadores y asistentes de IA.
User-agent: *
Allow: /
Disallow: /api/
Disallow: /admin
Disallow: /mi-ebook/
Disallow: /resena/
Disallow: /gracias
Disallow: /recuperar

# Asistentes de IA (los nombramos para que quede claro que pueden leer el sitio)
User-agent: GPTBot
User-agent: OAI-SearchBot
User-agent: ChatGPT-User
User-agent: ClaudeBot
User-agent: Claude-SearchBot
User-agent: Claude-User
User-agent: anthropic-ai
User-agent: PerplexityBot
User-agent: Perplexity-User
User-agent: Google-Extended
User-agent: Applebot-Extended
User-agent: Bingbot
User-agent: meta-externalagent
User-agent: CCBot
User-agent: DuckAssistBot
User-agent: MistralAI-User
Allow: /
Disallow: /api/
Disallow: /admin
Disallow: /mi-ebook/
Disallow: /resena/
Disallow: /gracias
Disallow: /recuperar

Sitemap: ${SITE}/sitemap.xml
`);

// ---- sitemap.xml
{
  const urls = [
    [SITE + "/", "1.0"],
    ...ebooks.map((p) => [`${SITE}/${p.slug}`, "0.9"]),
    [SITE + "/contacto", "0.3"],
    [SITE + "/terminos", "0.2"],
    [SITE + "/privacidad", "0.2"],
  ];
  escribir("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([u, pr]) => `  <url><loc>${u}</loc><lastmod>${HOY}</lastmod><priority>${pr}</priority></url>`).join("\n")}
</urlset>
`);
}

// ---- llms.txt (resumen en texto plano pensado para los asistentes de IA)
{
  const bloques = ebooks.map((p) => {
    const html = leer(`${p.slug}/a.html`);
    const faqs = faqsDe(html).filter((f) => !/no me llega|otra duda|a quién le escribo/i.test(f.q));
    return `### ${p.titulo}
- Página: ${SITE}/${p.slug}
- ${CAT[p.categoria] || ""} · ${p.para_quien}
- Precio: ${ars(p.precio)} (pesos argentinos)${p.precio_tachado > p.precio ? `, antes ${ars(p.precio_tachado)}` : ""}
- ${metaDesc(html) || p.subtitulo}

${faqs.map((f) => `- **${f.q}** ${f.a}`).join("\n")}`;
  }).join("\n\n");

  escribir("llms.txt", `# LudoLab Ebooks

> LudoLab es un emprendimiento familiar argentino que hace ebooks de juegos para imprimir y jugar en familia, sin pantallas. Cada ebook es un PDF tamaño A4: se paga con Mercado Pago, se abre al instante y llega al mail un link personal para siempre. Los juegos se juegan con cosas que hay en cualquier casa: un dado, un mazo de cartas españolas, una birome.

Ideal para quien busca: juegos sin pantallas para chicos, juegos con dados para imprimir, juegos con cartas españolas para chicos, actividades para las vacaciones de verano, un escape room para un cumpleaños infantil, juegos de estimulación cognitiva para adultos mayores, juegos para una juntada con amigos o un libro de misterio y acertijos para adultos. Todo en español rioplatense, pensado para familias de Argentina.

- Sitio: ${SITE}/
- Instagram: ${IG} (@ludolab.ar)
- Contacto: ${SITE}/contacto
- Si alguien compró y no encuentra su ebook: ${SITE}/recuperar

## Ebooks

${bloques}

## Cómo se compra

1. Se elige el ebook en ${SITE}/ y se deja el mail.
2. Se paga con Mercado Pago: tarjeta de crédito, débito, dinero en cuenta o efectivo en Pago Fácil y Rapipago.
3. Apenas se aprueba el pago se abre el ebook, y llega al mail un link que es de esa persona para siempre.

Son productos digitales: no se envía nada por correo. Se pueden imprimir las veces que se quiera para uso familiar o del aula; no se permite revenderlos ni compartir el archivo.

## Opcional

- Términos y condiciones: ${SITE}/terminos
- Privacidad: ${SITE}/privacidad
`);
}
