import * as React from 'react';
import { Box, Text } from '../../ink.js';
import { isDebugMode, isDebugToStdErr, getDebugLogPath } from 'src/utils/debug.js';
import { CondensedLogo } from './CondensedLogo.js';

/** Session header shown at the top of the transcript. */
export function LogoV2() {
  return <>
      <CondensedLogo />
      {isDebugMode() && <Box paddingLeft={2} flexDirection="column"><Text color="warning">Debug mode enabled</Text><Text dimColor={true}>Logging to: {isDebugToStdErr() ? 'stderr' : getDebugLogPath()}</Text></Box>}
    </>;
}
