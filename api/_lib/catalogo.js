import fs from "node:fs";
import path from "node:path";

// Catálogo de ebooks: un solo archivo, productos.json en la raíz del sitio.
let cache;
export function catalogo() {
  if (!cache) cache = JSON.parse(fs.readFileSync(path.join(process.cwd(), "productos.json"), "utf8"));
  return cache;
}
export const productos = () => catalogo().productos;
// Para vender: solo productos activos. Para entregar: cualquiera (un ebook dado de baja se sigue pudiendo abrir).
export const producto = (slug) => productos().find((p) => p.slug === slug) || null;
export const productoActivo = (slug) => productos().find((p) => p.slug === slug && p.activo !== false) || null;
// Complemento (order bump): se ofrece como casilla en la compra de otro ebook.
// tipo "complemento" = no se vende solo (no aparece en el portal).
export const esComplemento = (p) => p?.tipo === "complemento";
// En productos.json, "complemento" puede ser un slug ("7-diferencias") o {slug, precio}:
// con precio, otro ebook del catálogo se ofrece como agregado a un precio especial.
export const refComplemento = (prod) =>
  typeof prod?.complemento === "string" ? { slug: prod.complemento } : (prod?.complemento?.slug ? prod.complemento : null);
// Precio del complemento slug dentro de la compra de prod (o null si no es su complemento)
export function precioComplemento(prod, slug) {
  const ref = refComplemento(prod), c = producto(slug);
  if (!ref || !c || ref.slug !== slug) return null;
  return Number(ref.precio ?? c.precio);
}
// Complemento que se puede vender hoy con este ebook, con el precio que corresponde en esta compra
export function complementoDe(prod) {
  const ref = refComplemento(prod), c = ref && productoActivo(ref.slug);
  if (!c || c.slug === prod.slug) return null;
  return { ...c, precio: precioComplemento(prod, c.slug) };
}
