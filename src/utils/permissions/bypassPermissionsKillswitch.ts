import { useEffect } from 'react'
import {
  type AppState,
  useAppState,
  useSetAppState,
} from 'src/state/AppState.js'
import type { ToolPermissionContext } from 'src/Tool.js'
import {
  createDisabledBypassPermissionsContext,
  shouldDisableBypassPermissions,
} from './permissionSetup.js'

let bypassPermissionsCheckRan = false
let bypassPermissionsCheckPromise: Promise<void> | null = null

type BypassPermissionsCheckDeps = {
  createDisabledBypassPermissionsContext: typeof createDisabledBypassPermissionsContext
  shouldDisableBypassPermissions: typeof shouldDisableBypassPermissions
}

const DEFAULT_BYPASS_PERMISSIONS_CHECK_DEPS: BypassPermissionsCheckDeps = {
  createDisabledBypassPermissionsContext,
  shouldDisableBypassPermissions,
}

export async function checkAndDisableBypassPermissionsIfNeeded(
  toolPermissionContext: ToolPermissionContext,
  setAppState: (f: (prev: AppState) => AppState) => void,
  deps: BypassPermissionsCheckDeps = DEFAULT_BYPASS_PERMISSIONS_CHECK_DEPS,
): Promise<void> {
  // Check if bypassPermissions should be disabled based on Statsig gate.
  // Share the in-flight check so startup and the first query both wait on the
  // same authoritative verdict instead of racing each other.
  if (bypassPermissionsCheckRan) {
    return
  }

  if (!toolPermissionContext.isBypassPermissionsModeAvailable) {
    return
  }

  if (bypassPermissionsCheckPromise) {
    return bypassPermissionsCheckPromise
  }

  bypassPermissionsCheckPromise = (async () => {
    const shouldDisable = await deps.shouldDisableBypassPermissions()
    if (!shouldDisable) {
      bypassPermissionsCheckRan = true
      return
    }

    setAppState(prev => {
      return {
        ...prev,
        toolPermissionContext: deps.createDisabledBypassPermissionsContext(
          prev.toolPermissionContext,
        ),
      }
    })
    bypassPermissionsCheckRan = true
  })().finally(() => {
    bypassPermissionsCheckPromise = null
  })

  return bypassPermissionsCheckPromise
}

/**
 * Reset the run-once flag for checkAndDisableBypassPermissionsIfNeeded.
 * Call this after /login so the gate check re-runs with the new org.
 */
export function resetBypassPermissionsCheck(): void {
  bypassPermissionsCheckRan = false
  bypassPermissionsCheckPromise = null
}

export function useKickOffCheckAndDisableBypassPermissionsIfNeeded(): void {
  const toolPermissionContext = useAppState(s => s.toolPermissionContext)
  const setAppState = useSetAppState()

  // Kick off the authoritative check on mount and whenever dangerous-mode
  // availability appears later in the session (for example after settings load
  // or org-aware login changes).
  useEffect(() => {
    void checkAndDisableBypassPermissionsIfNeeded(
      toolPermissionContext,
      setAppState,
    )
  }, [toolPermissionContext, setAppState])
}

