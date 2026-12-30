export const APP_VERSION = 'v1.4.0'
export const RELEASE_TAG = 'v1.4.0'
export const RELEASE_ZIP_URL =
  'https://github.com/WhyWHY-Web/dianchi-waterbrief/releases/tag/v1.4.0'

export const DATA_WINDOW = {
  start: '2015-01',
  end: '2025-12',
  firstValidMonth: '2017-12',
  periods: 132,
  leadingEmptyMonths: 35,
  coverageMonths: 97,
  validObservedMonths: 77,
  inSpanEmptyMonths: 20,
  totalEmptyMonths: 55,
  cells: 281,
  slots: 37092,
  validSlots: 17996,
  missingSlots: 19096,
  gapCounts: {
    noScene: 14612,
    cloudShadowSnow: 3383,
    lowCoverage: 926,
    noValidReflectance: 175,
  },
} as const
