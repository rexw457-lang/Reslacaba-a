// Limpieza de platillos que ya no deben aparecer en el menú.
//
// Se hace "soft delete" (isDeleted: true), igual que el botón de eliminar de
// la pantalla de Menús: no se pierde el historial de pedidos que ya usaron
// esos platillos y, si hiciera falta, se pueden recuperar desde la base.
//
// Se ejecuta en cada arranque del servidor y desde fix-menu-prices.js.
// Es idempotente: si ya no queda nada por quitar, no toca nada.

const norm = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

// Cada regla recibe un platillo { name, category } y devuelve true si hay
// que quitarlo del menú.
const REMOVAL_RULES = [
  // Sodas: quitar "Típico".
  { label: 'Sodas / Típico', test: (i) => norm(i.category).includes('soda') && norm(i.name).includes('tipico') },

  // Starbucks: quitar White Mocha.
  { label: 'Starbucks / White Mocha', test: (i) => norm(i.category).includes('starbucks') && norm(i.name).includes('white mocha') },

  // Categoría completa "Bebidas frías".
  { label: 'Categoría Bebidas frías', test: (i) => /^bebidas fr[i]as$/.test(norm(i.category)) },

  // Extras: el botón único "Porción de Camarones (…varias opciones…)" se
  // reemplaza por un botón por cada preparación (ver seed en server.js).
  { label: 'Extras / Porción de Camarones (botón con opciones)', test: (i) => norm(i.category) === 'extras' && /^porcion de camarones \(/.test(norm(i.name)) },

  // Platos fuertes repetidos.
  { label: 'Platos Fuertes / Camarones a la Diabla', test: (i) => norm(i.category) === 'platos fuertes' && norm(i.name) === 'camarones a la diabla' },
  { label: 'Platos Fuertes / Camarones al Ajillo', test: (i) => norm(i.category) === 'platos fuertes' && norm(i.name) === 'camarones al ajillo' },
  { label: 'Platos Fuertes / Mojarra Frita (Empanizada o al Vapor)', test: (i) => norm(i.category) === 'platos fuertes' && /^mojarra frita \(empanizada o al vapor\)$/.test(norm(i.name)) },
  { label: 'Platos Fuertes / Alitas en Barbacoa o Búfalo', test: (i) => norm(i.category) === 'platos fuertes' && /^alitas en barbacoa o bufalo$/.test(norm(i.name)) },

  // Postres: solo se quedan "Crepas" y "Yogurt con frutas"; todo lo demás se quita.
  { label: 'Postres (solo Crepas y Yogurt con frutas)', test: (i) => norm(i.category) === 'postres' && !/^crepas$/.test(norm(i.name)) && !/^yogu?rt con frutas$/.test(norm(i.name)) },
  { label: 'Platos Fuertes / Pechuga Empanizada o a la Plancha', test: (i) => norm(i.category) === 'platos fuertes' && norm(i.name) === 'pechuga empanizada o a la plancha' },
];

// "Costillas en Barbacoa" está repetida: se quita únicamente si queda otra
// costilla en Platos Fuertes, para no dejar el menú sin costillas.
const isCostillasBarbacoa = (i) => norm(i.category) === 'platos fuertes' && norm(i.name) === 'costillas en barbacoa';
const isAnyCostilla = (i) => norm(i.category) === 'platos fuertes' && norm(i.name).includes('costilla');

export const applyMenuCleanup = async (MenuItem) => {
  const items = await MenuItem.find({ isDeleted: { $ne: true } }).select('name category');
  const toDelete = new Map();

  for (const item of items) {
    const rule = REMOVAL_RULES.find((r) => r.test(item));
    if (rule) toDelete.set(String(item._id), `${rule.label} → ${item.name}`);
  }

  const costillas = items.filter(isAnyCostilla);
  const costillasRepetidas = costillas.filter(isCostillasBarbacoa);
  if (costillasRepetidas.length > 0) {
    if (costillas.length > costillasRepetidas.length) {
      // Hay otra versión: se quitan todas las "Costillas en Barbacoa".
      costillasRepetidas.forEach((i) => toDelete.set(String(i._id), `Platos Fuertes / ${i.name}`));
    } else if (costillasRepetidas.length > 1) {
      // Solo hay copias idénticas: se deja una.
      costillasRepetidas.slice(1).forEach((i) => toDelete.set(String(i._id), `Platos Fuertes / ${i.name} (duplicada)`));
    } else {
      console.warn('[Seed] "Costillas en Barbacoa" no se quitó: es la única costilla del menú. Bórrala desde Menús si realmente sobra.');
    }
  }

  if (toDelete.size === 0) return 0;

  await MenuItem.updateMany({ _id: { $in: [...toDelete.keys()] } }, { $set: { isDeleted: true } });
  toDelete.forEach((label) => console.log(`[Seed] Quitado del menú: ${label}`));
  return toDelete.size;
};

// Lista de nombres que el seed NO debe volver a crear.
export const isRemovedFromMenu = (item) =>
  REMOVAL_RULES.some((r) => r.test(item)) || isCostillasBarbacoa(item);