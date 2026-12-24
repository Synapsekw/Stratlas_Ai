/** Location references and report close-up on an imported finding. */
export const enInspectionLocator = {
  'inspectionLocator.title': 'Location reference',
  'inspectionLocator.component': 'Component or zone',
  'inspectionLocator.landmark': 'Reference landmark',
  'inspectionLocator.station': 'Height or station',
  'inspectionLocator.componentHint': 'Roof plate',
  'inspectionLocator.landmarkHint': 'East hatch',
  'inspectionLocator.stationHint': '2 m above deck',
  'inspectionLocator.scene': 'Open the 3D view in Scene to frame the PDF close-up.',
  'inspectionLocator.frame': 'Frame the pin in 3D for the PDF close-up.',
  'inspectionLocator.saved': 'PDF close-up saved',
  'inspectionLocator.changed':
    'The saved view no longer fits this pin. The PDF will use an automatic view.',
  'inspectionLocator.outside': 'Centre the pin in the 3D view and save again.',
  'inspectionLocator.save': 'Save view',
  'inspectionLocator.update': 'Update view',
  'inspectionLocator.saveTip': 'Use the current 3D camera for this finding’s PDF close-up.',
  'inspectionLocator.show': 'Show view',
  'inspectionLocator.showTip': 'Return to the saved camera position in 3D.',
  'inspectionLocator.reset': 'Reset',
  'inspectionLocator.resetTip': 'Remove the saved view and use an automatic PDF close-up.',
} as const satisfies Record<string, string>;
