import type { StarClass, StarSpec } from '../types/space';

function hexToRgb01(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// Weights sum to 100.0% with elevated O/B frequency for spectral variety.
export const STAR_CATALOG: readonly StarSpec[] = [
  {
    cls: 'O',
    weight: 6.0,
    coreColor: '#CBE3FF',
    coronaColor: '#4F8EFF',
    lightColor: '#9EC4FF',
    coreRgb: hexToRgb01('#CBE3FF'),
    coronaRgb: hexToRgb01('#4F8EFF'),
    lightRgb: hexToRgb01('#9EC4FF'),
  },
  {
    cls: 'B',
    weight: 19.5,
    coreColor: '#E3F0FF',
    coronaColor: '#74ADFF',
    lightColor: '#BAD7FF',
    coreRgb: hexToRgb01('#E3F0FF'),
    coronaRgb: hexToRgb01('#74ADFF'),
    lightRgb: hexToRgb01('#BAD7FF'),
  },
  {
    cls: 'A',
    weight: 8.5,
    coreColor: '#F5F8FF',
    coronaColor: '#A9C8FA',
    lightColor: '#DCE8FF',
    coreRgb: hexToRgb01('#F5F8FF'),
    coronaRgb: hexToRgb01('#A9C8FA'),
    lightRgb: hexToRgb01('#DCE8FF'),
  },
  {
    cls: 'F',
    weight: 10.0,
    coreColor: '#FFF7E6',
    coronaColor: '#F5DA9D',
    lightColor: '#FFF0CE',
    coreRgb: hexToRgb01('#FFF7E6'),
    coronaRgb: hexToRgb01('#F5DA9D'),
    lightRgb: hexToRgb01('#FFF0CE'),
  },
  {
    cls: 'G',
    weight: 12.0,
    coreColor: '#FFE8B3',
    coronaColor: '#F2B65A',
    lightColor: '#FFDFA0',
    coreRgb: hexToRgb01('#FFE8B3'),
    coronaRgb: hexToRgb01('#F2B65A'),
    lightRgb: hexToRgb01('#FFDFA0'),
  },
  {
    cls: 'K',
    weight: 18.0,
    coreColor: '#FFBA70',
    coronaColor: '#E6763A',
    lightColor: '#FFC185',
    coreRgb: hexToRgb01('#FFBA70'),
    coronaRgb: hexToRgb01('#E6763A'),
    lightRgb: hexToRgb01('#FFC185'),
  },
  {
    cls: 'M',
    weight: 26.0,
    coreColor: '#FF7F5C',
    coronaColor: '#B83B3E',
    lightColor: '#FF9675',
    coreRgb: hexToRgb01('#FF7F5C'),
    coronaRgb: hexToRgb01('#B83B3E'),
    lightRgb: hexToRgb01('#FF9675'),
  },
];

export function getStarSpec(cls: StarClass): StarSpec {
  return STAR_CATALOG.find((s) => s.cls === cls) ?? STAR_CATALOG[4];
}

export function pickStarSpec(u01: number): StarSpec {
  const target = Math.max(0, Math.min(0.999999, u01)) * 100;
  let acc = 0;
  for (let i = 0; i < STAR_CATALOG.length; i++) {
    acc += STAR_CATALOG[i].weight;
    if (target < acc) return STAR_CATALOG[i];
  }
  return STAR_CATALOG[STAR_CATALOG.length - 1];
}
