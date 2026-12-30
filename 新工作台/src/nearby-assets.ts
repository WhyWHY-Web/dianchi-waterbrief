import manifest from '../public/nearby/v1/manifest.json'
import basinScene from '../public/nearby/v1/basin-scene.json'

export const nearbyPackages = manifest.packages
export const nearbyVersion = manifest.version
export const dianchiBasinScene = basinScene

export const nearbyAsset = (file: string) => {
  const all = [
    ...nearbyPackages.flatMap((item) => [item.imagery, item.elevation]),
    basinScene.imagery,
    basinScene.elevation,
    ...(basinScene.buildings ? [basinScene.buildings] : []),
    ...(basinScene.closeups ?? []),
  ]
  const hash = all.find((asset) => asset.file === file)?.sha256
  return new URL('nearby/v1/' + file + '?v=' + (hash ?? nearbyVersion), new URL(import.meta.env.BASE_URL, window.location.href)).href
}

export const nearbyAt = (lon: number, lat: number) =>
  nearbyPackages.find((item) => {
    const [w, s, e, n] = item.imagery.bounds
    return lon >= w && lon <= e && lat >= s && lat <= n
  })
