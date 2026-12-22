/* global document, localStorage */
// Applies the saved theme before the first paint. A file of its own because the
// Content-Security-Policy allows no inline scripts.
try {
  var rawSurface = localStorage.getItem("farabi-surface");
  var legacyScheme = localStorage.getItem("color-scheme");
  var surface =
    rawSurface === "paper" ||
    rawSurface === "night" ||
    rawSurface === "amoled"
      ? rawSurface
      : legacyScheme === "dark"
        ? "night"
        : "paper";
  var rawAccent = localStorage.getItem("farabi-accent");
  var validAccents = [
    "terracotta",
    "blue",
    "green",
    "red",
    "brown",
    "petrol",
    "plum",
    "graphite",
  ];
  var accent =
    validAccents.indexOf(rawAccent) !== -1 ? rawAccent : "terracotta";
  var resolved = surface === "paper" ? "light" : "dark";
  var meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = resolved;
  document.documentElement.dataset.surface = surface;
  document.documentElement.dataset.accent = accent;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.classList.toggle("dark", resolved === "dark");
} catch {
  document.documentElement.dataset.surface = "paper";
  document.documentElement.dataset.accent = "terracotta";
  document.documentElement.dataset.theme = "light";
}
