import { readFileSync } from 'node:fs';

// The hospital's Master Health Checkup packages and add-on tests (names, prices, contents), as given by
// the MHC department. Kept in mhc-packages.json, not in the HIS: the HIS package master mixes these with
// corporate, staff, antenatal and IVF packages. Prices change there without a code change.
const file = new URL('./mhc-packages.json', import.meta.url);
const raw = JSON.parse(readFileSync(file, 'utf8'));

const text = (v) => String(v ?? '').trim();
const price = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);

export const PACKAGES = (raw.packages || [])
  .filter((p) => p.is_active !== false && text(p.id))
  .map((p) => ({
    id: text(p.id),
    name: text(p.name),
    price: price(p.price),
    duration: text(p.duration) || null,
    category: text(p.category) || null,
    description: text(p.description) || null,
    fasting: p.fasting_required !== false,
    instructions: text(p.fasting_instructions) || text(raw.general_instructions) || null,
    includes: (p.includes || []).map(text).filter(Boolean),
  }));

export const ADDONS = (raw.addon_tests || [])
  .filter((a) => text(a.id))
  .map((a) => ({ id: text(a.id), name: text(a.name), price: price(a.price) }));

export const CHECKUP_INFO = {
  reportingTime: text(raw.reporting_time) || null,
  instructions: text(raw.general_instructions) || null,
};

const byId = (list) => new Map(list.map((x) => [x.id, x]));
const packageMap = byId(PACKAGES);
const addonMap = byId(ADDONS);
export const packageById = (id) => packageMap.get(id) || null;
export const addonById = (id) => addonMap.get(id) || null;

// Whether a package already contains what an add-on test checks, so the add-on is not suggested twice
// (e.g. the Premium Diabetic package includes Vitamin D; Well Women includes the mammogram).
const ADDON_COVERED_BY = {
  vitamin_d: /vitamin[\s-]*d\b/i,
  vitamin_b12: /\bb\s*12\b/i,
  thyroid_complete: /thyroid\s+(function|profile)/i,
  hba1c: /hba1c/i,
  psa: /\bpsa\b|prostate/i,
  mammography: /mammogra/i,
  bone_density: /bone\s+density|dexa/i,
  stress_test: /treadmill|stress\s+test|\btmt\b/i,
};
export function packageCovers(pkg, addonId) {
  const re = ADDON_COVERED_BY[addonId];
  return Boolean(pkg && re && pkg.includes.some((i) => re.test(i)));
}
