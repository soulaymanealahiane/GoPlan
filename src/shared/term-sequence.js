// @ts-check
import institution from "../institution.json" with { type: "json" };
/** @typedef {{season:string, year:number}} Term */
/** @param {string|undefined} required @param {Term|undefined} previous @param {Term} current */
export function followsSeason(required, previous, current) {
  if (!required) return true;
  const seasons = institution.calendar;
  if (!seasons.includes(current.season) || !seasons.includes(required))
    return false;
  const gap =
    (current.year - (previous?.year ?? 0)) * seasons.length +
    seasons.indexOf(current.season) -
    seasons.indexOf(required);
  return previous?.season === required && gap === 1;
}
