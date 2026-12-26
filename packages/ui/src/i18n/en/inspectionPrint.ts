/** Location plates shared by both confined-space reports. */
export const enInspectionPrint = {
  'inspectionPrint.invalidScope':
    'Issued reports require a saved selection of approved or closed findings in the chosen rooms.',
  'inspectionPrint.needsMark': 'Select a marked photo for {code} before delivery.',
  'inspectionPrint.badPhoto':
    '{code} has a missing or unreadable selected photo. Restore it or review the selection before issuing.',
  'inspectionPrint.badView':
    '{code} could not render its 3D views. Check the room scan before issuing.',
  'inspectionPrint.badMeasurement':
    '{code} has a missing or ambiguous measurement. Check the link before issuing.',
  'inspectionPrint.issued': 'Issued · {id} · Revision {revision}',
  'inspectionPrint.issuedOn': 'Issued on',
  'inspectionPrint.prepared': 'Prepared by',
  'inspectionPrint.reviewed': 'Reviewed by',
  'inspectionPrint.approved': 'Approved by',
  'inspectionPrint.change': 'Revision note',
  'inspectionPrint.supersedes': 'Supersedes revision {revision}',
  'inspectionPrint.exceptions': 'Approved exceptions',
  'inspectionPrint.noExceptions': 'No exceptions recorded.',
  'inspectionPrint.assessment':
    'Visual inspection only. This report does not certify structural integrity.',
  'inspectionPrint.limit': 'Approved scope',
  'inspectionPrint.limitText':
    'Only the selected findings are included. See the approval record for the scope and any exceptions.',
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
