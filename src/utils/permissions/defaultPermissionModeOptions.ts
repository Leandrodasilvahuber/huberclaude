
import {
  EXTERNAL_PERMISSION_MODES,
  type PermissionMode,
} from './PermissionMode.js'

/**
 * Default-mode settings intentionally exclude the dangerous always-on modes.
 * Those remain available via explicit session/CLI flows, but not as a normal
 * persisted picker choice.
 */
export function getDefaultPermissionModeOptions(
  showAutoInDefaultModePicker: boolean,
): PermissionMode[] {
  const priorityOrder: PermissionMode[] = ['default', 'plan']
  const allModes: readonly PermissionMode[] = EXTERNAL_PERMISSION_MODES
  const excluded: PermissionMode[] = ['bypassPermissions', 'fullAccess']

  return [
    ...priorityOrder,
    ...allModes.filter(
      mode => !priorityOrder.includes(mode) && !excluded.includes(mode),
    ),
  ]
}
