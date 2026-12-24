/** Location plates shared by both confined-space reports. */
export const enInspectionPrint = {
  'inspectionPrint.sensor': 'Wall distance {distance}.',
  'inspectionPrint.hit': 'Point cloud {distance} away.',
  'inspectionPrint.original': 'Original reading · {reading}',
  'inspectionPrint.agree': 'Distances agree within tolerance. This does not confirm the surface.',
  'inspectionPrint.component': 'Component / zone',
  'inspectionPrint.landmark': 'Reference landmark',
  'inspectionPrint.station': 'Height / station',
  'inspectionPrint.overview': 'Room overview',
  'inspectionPrint.path': 'Flight path in blue',
  'inspectionPrint.noPath': 'Flight path unavailable',
  'inspectionPrint.detail': 'Close-up',
  'inspectionPrint.saved': 'Saved view',
  'inspectionPrint.inspection': 'Inspection angle · centred on pin',
  'inspectionPrint.cutaway': 'Fallback cutaway · centred on pin',
  'inspectionPrint.noOverview': 'Room overview unavailable.',
  'inspectionPrint.noDetail': 'Close-up unavailable.',
  'inspectionPrint.unplaced': 'Unplaced finding. No pin or close-up.',
  'inspectionPrint.noViews': 'Location views unavailable.',
  'inspectionPrint.noPins_one': '{count} finding has no 3D position, so it has no pin or close-up.',
  'inspectionPrint.noPins_other':
    '{count} findings have no 3D position, so they have no pin or close-up.',
} as const satisfies Record<string, string>;
