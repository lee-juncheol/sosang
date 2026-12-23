import type { RecipeSettings } from './model.ts'

export interface ExampleRecipe { id: string; name: string; settings: RecipeSettings; exposure?: string; inspiredBy: string; author?: string; url?: string }

/** Example recipes: settings only, approximations of popular published Fuji recipes (numbers are not copyrightable;
 *  names credit the inspiration). Kelvin null = Auto WB. FX Blue as published, X-Trans V version where there are two. */
export const EXAMPLE_RECIPES: ExampleRecipe[] = [
  { id: 'portra400v2', name: 'Kodak Portra 400 v2', inspiredBy: 'Fuji X Weekly',
    settings: { base: 'fuji_sim_classic_chrome', shadow: -2, highlight: 0, color: 2, dr: 400, chrome: 2, fxBlue: 0, wbR: 1, wbB: -6, kelvin: 5200 } },
  { id: 'kodachrome64', name: 'Kodachrome 64', inspiredBy: 'Fuji X Weekly',
    settings: { base: 'fuji_sim_classic_chrome', shadow: 0.5, highlight: 0, color: 2, dr: 200, chrome: 2, fxBlue: 0, wbR: 2, wbB: -5, kelvin: null } },
  { id: 'reggiesportra', name: "Reggie's Portra", inspiredBy: 'Fuji X Weekly',
    settings: { base: 'fuji_sim_classic_chrome', shadow: -1, highlight: -1, color: 2, dr: 100, chrome: 2, fxBlue: 1, wbR: 2, wbB: -4, kelvin: null } },
  { id: 'kodakgold200', name: 'Kodak Gold 200', inspiredBy: 'Fuji X Weekly',
    settings: { base: 'fuji_sim_classic_chrome', shadow: 0.5, highlight: -1.5, color: 3, dr: 400, chrome: 1, fxBlue: 0, wbR: 4, wbB: -5, kelvin: null } },
  { id: 'reggiessuperia', name: "Reggie's Superia", inspiredBy: 'Fuji X Weekly',
    settings: { base: 'fuji_sim_classic_neg', shadow: -1, highlight: -2, color: 1, dr: 100, chrome: 2, fxBlue: 2, wbR: 1, wbB: -3, kelvin: null } },
  { id: 'pacificblues', name: 'Pacific Blues', inspiredBy: 'Fuji X Weekly',
    settings: { base: 'fuji_sim_classic_neg', shadow: 3, highlight: -2, color: 4, dr: 400, chrome: 2, fxBlue: 1, wbR: 1, wbB: -3, kelvin: 5800 } },
  { id: 'cinestill800t', name: 'CineStill 800T', inspiredBy: 'Fuji X Weekly',
    settings: { base: 'fuji_sim_eterna', shadow: 2, highlight: 0, color: 4, dr: 400, chrome: 2, fxBlue: 1, wbR: -6, wbB: -4, kelvin: 4200, green: 0.9 } },
  { id: 'easyrealaace', name: 'Easy Reala Ace', inspiredBy: 'Fuji X Weekly',
    settings: { base: 'fuji_sim_reala_ace', shadow: 0, highlight: -1, color: 0, dr: 400, chrome: 2, fxBlue: 1, wbR: 0, wbB: 0, kelvin: null } },
  // Popular FUJISTYLE recipes (by likes, 2026-12-16): Auto or near-daylight WB, simulations we supply.
  { id: 'classicneg_continental', name: "Classic Continental", inspiredBy: 'FUJISTYLE', author: "Kat", url: 'https://www.fujistyleapp.com/fujifilm-recipes/classic-continental-ac236abc/',
    settings: { base: "fuji_sim_classic_neg", shadow: -0.5, highlight: -1, color: 1, dr: 100, chrome: 1, fxBlue: 1, wbR: 3, wbB: -2, kelvin: null } },
  { id: 'portra400_cw', name: "Portra 400", inspiredBy: 'FUJISTYLE', author: "clockwise_yvr", url: 'https://www.fujistyleapp.com/fujifilm-recipes/portra-400-05b11ef9/', exposure: "-1 to +2/3",
    settings: { base: "fuji_sim_classic_chrome", shadow: -1, highlight: -1, color: 2, dr: 100, chrome: 2, fxBlue: 1, wbR: 2, wbB: -4, kelvin: null } },
  { id: 'everydaychrome', name: "Every Day Chrome", inspiredBy: 'FUJISTYLE', author: "Yen I", url: 'https://www.fujistyleapp.com/fujifilm-recipes/every-day-chrome-fd25b822/',
    settings: { base: "fuji_sim_classic_chrome", shadow: -2, highlight: -2, color: 3, dr: 100, chrome: 2, fxBlue: 1, wbR: 2, wbB: -3, kelvin: null } },
  { id: 'prettycubanace', name: "Pretty CubanAce", inspiredBy: 'FUJISTYLE', author: "JONNYFL", url: 'https://www.fujistyleapp.com/fujifilm-recipes/pretty-cubanace-9e0b8ee5/',
    settings: { base: "fuji_sim_reala_ace", shadow: 1.5, highlight: -2, color: 1, dr: 400, chrome: 2, fxBlue: 2, wbR: 4, wbB: -5, kelvin: null } },
  { id: 'warmfilm', name: "Warm Film", inspiredBy: 'FUJISTYLE', author: "Emily", url: 'https://www.fujistyleapp.com/fujifilm-recipes/warm-film-8ff8686f/',
    settings: { base: "fuji_sim_classic_chrome", shadow: -2, highlight: -2, color: 4, dr: 400, chrome: 2, fxBlue: 2, wbR: 5, wbB: -6, kelvin: null } },
  { id: 'cinematicgold', name: "Cinematic Gold", inspiredBy: 'FUJISTYLE', author: "NadiH", url: 'https://www.fujistyleapp.com/fujifilm-recipes/cinematic-gold-6db3f54c/', exposure: "0 to +1",
    settings: { base: "fuji_sim_classic_neg", shadow: 0, highlight: 0, color: 3, dr: 400, chrome: 0, fxBlue: 0, wbR: 4, wbB: -5, kelvin: null } },
  { id: 'kawaguchiko', name: "Kawaguchiko", inspiredBy: 'FUJISTYLE', author: "mir.graphy", url: 'https://www.fujistyleapp.com/fujifilm-recipes/kawaguchiko-6f0e32c2/',
    settings: { base: "fuji_sim_classic_neg", shadow: 1, highlight: -2, color: 4, dr: 400, chrome: 2, fxBlue: 2, wbR: 4, wbB: -5, kelvin: null } },
  { id: 'terracottasun', name: "Terracotta Sun", inspiredBy: 'FUJISTYLE', author: "kimCA", url: 'https://www.fujistyleapp.com/fujifilm-recipes/terracotta-sun-a9ec7abd/',
    settings: { base: "fuji_sim_provia", shadow: -1.5, highlight: -2, color: 2, dr: 100, chrome: 2, fxBlue: 1, wbR: 5, wbB: -5, kelvin: null } },
  { id: 'kodakultramax400', name: "Kodak Ultramax 400", inspiredBy: 'FUJISTYLE', author: "tousnt_", url: 'https://www.fujistyleapp.com/fujifilm-recipes/kodak-ultramax-400-93cc23c6/',
    settings: { base: "fuji_sim_classic_chrome", shadow: 1, highlight: 1, color: 4, dr: 200, chrome: 1, fxBlue: 0, wbR: -1, wbB: -5, kelvin: null } },
  { id: 'summerdrift', name: "Summer Drift", inspiredBy: 'FUJISTYLE', author: "jtania", url: 'https://www.fujistyleapp.com/fujifilm-recipes/summer-drift-1ef67540/',
    settings: { base: "fuji_sim_classic_chrome", shadow: -1, highlight: -1, color: 3, dr: 100, chrome: 0, fxBlue: 0, wbR: -3, wbB: -2, kelvin: 5700 } },
  { id: 'cherrynegative', name: "Cherry Negative", inspiredBy: 'FUJISTYLE', author: "triciagraphy", url: 'https://www.fujistyleapp.com/fujifilm-recipes/cherry-negative-b17fad33/',
    settings: { base: "fuji_sim_classic_neg", shadow: -0.5, highlight: -0.5, color: 4, dr: 400, chrome: 2, fxBlue: 2, wbR: 4, wbB: 1, kelvin: 6500 } },
]
