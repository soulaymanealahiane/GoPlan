// @ts-check
/** @typedef {{season:string, year:number}} Term */
/** @param {string|undefined} required @param {Term|undefined} previous @param {Term} current */
export function followsSeason(required, previous, current) {
  if (!required) return true;
  const seasons = ["Spring", "Summer", "Fall"];
  const gap =
    (current.year - (previous?.year ?? 0)) * 3 +
    seasons.indexOf(current.season) -
    seasons.indexOf(required);
  return previous?.season === required && gap === 1;
}
