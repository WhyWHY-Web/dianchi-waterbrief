export type MeasurementStatus = 'measured' | 'unmeasured' | 'below_dl' | 'invalid' | 'pending_review'

export type FieldRecord = {
  kind: 'sensor' | 'uav'
  recordId: string
  name: string
  observedAt: string
  lon: number | null
  lat: number | null
  bbox: number[] | null
  variable: string
  value: number | null
  unit: string
  source: string
  quality: 'manual_pending_review'
  measurementStatus?: MeasurementStatus
  detectionLimit?: number | null
}
