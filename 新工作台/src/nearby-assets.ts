import manifest from '../public/nearby/v1/manifest.json'
import basinScene from '../public/nearby/v1/basin-scene.json'

export const nearbyPackages = manifest.packages
export const nearbyVersion = manifest.version
export const dianchiBasinScene = basinScene

export const nearbyAsset = (file: string) => {
  const scene = basinScene as typeof basinScene & { waterReference?: { file: string; sha256: string } }
  const all = [
    ...nearbyPackages.flatMap((item) => [item.imagery, item.elevation]),
    scene.imagery,
    scene.elevation,
    ...(scene.waterReference ? [scene.waterReference] : []),
    ...(scene.buildings ? [scene.buildings] : []),
    ...(scene.closeups ?? []),
  ]
  const hash = all.find((asset) => asset.file === file)?.sha256
  return new URL('nearby/v1/' + file + '?v=' + (hash ?? nearbyVersion), new URL(import.meta.env.BASE_URL, window.location.href)).href
}

export const nearbyAt = (lon: number, lat: number) =>
  nearbyPackages.find((item) => {
    const [w, s, e, n] = item.imagery.bounds
    return lon >= w && lon <= e && lat >= s && lat <= n
  })
