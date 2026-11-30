/* Cuenta la visita a esta página para el embudo del panel de ventas (sin cookies, sin datos personales). */
(function () {
  try {
    if (window.self !== window.top || /[?&]nocount/.test(location.search)) return;
    var seg = location.pathname.split("/").filter(Boolean), s = seg[0] || "portal";
    if (s.indexOf(".") > -1) return;
    var hoy = new Date().toISOString().slice(0, 10), k = "ll_ev_" + s, u = 1;
    try { u = localStorage.getItem(k) === hoy ? 0 : 1; localStorage.setItem(k, hoy); } catch (e) {}
    var data = JSON.stringify({ s: s, u: u });
    if (!(navigator.sendBeacon && navigator.sendBeacon("/api/evento", new Blob([data], { type: "application/json" }))))
      fetch("/api/evento", { method: "POST", headers: { "Content-Type": "application/json" }, body: data, keepalive: true });
  } catch (e) {}
})();
