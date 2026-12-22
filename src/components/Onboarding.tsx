import React, { useCallback, useEffect, useState } from 'react';
import { type AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS, logEvent } from 'src/services/analytics/index.js';
import { setupTerminal, shouldOfferTerminalSetup } from '../commands/terminalSetup/terminalSetup.js';
import { PRODUCT_DISPLAY_NAME } from '../constants/product.js';
import { useExitOnCtrlCDWithKeybindings } from '../hooks/useExitOnCtrlCDWithKeybindings.js';
import { useTerminalSize } from '../hooks/useTerminalSize.js';
import { Box, Newline, Text, useTheme } from '../ink.js';
import { colorize } from '../ink/colorize.js';
import { useKeybindings } from '../keybindings/useKeybinding.js';
import { env } from '../utils/env.js';
import { gracefulShutdownSync } from '../utils/gracefulShutdown.js';
import { getTheme, type ThemeSetting } from '../utils/theme.js';
import { Select } from './CustomSelect/select.js';
import { WelcomeTitle } from './LogoV2/WelcomeV2.js';
import { ThemePicker } from './ThemePicker.js';
type StepId = 'agreement' | 'theme' | 'terminal-setup';
interface OnboardingStep {
  id: StepId;
  component: React.ReactNode;
}
type Props = {
  onDone(): void;
};
export function Onboarding({
  onDone
}: Props): React.ReactNode {
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [theme, setTheme] = useTheme();
  const { columns } = useTerminalSize();
  const agreementWidth = Math.max(1, columns - 4);
  useEffect(() => {
    logEvent('tengu_began_setup', {
    });
  }, []);
  function goToNextStep() {
    if (currentStepIndex < steps.length - 1) {
      const nextIndex = currentStepIndex + 1;
      setCurrentStepIndex(nextIndex);
      logEvent('tengu_onboarding_step', {
        stepId: steps[nextIndex]?.id as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS
      });
    } else {
      onDone();
    }
  }
  function handleThemeSelection(newTheme: ThemeSetting) {
    setTheme(newTheme);
    goToNextStep();
  }
  const exitState = useExitOnCtrlCDWithKeybindings();

  // Define all onboarding steps
  const themeStep = <Box marginX={1}>
      <ThemePicker onThemeSelect={handleThemeSelection} showIntroText={true} introHeader={<Box flexDirection="column" gap={1}>
          <Text><Text color="claude">Congrats &amp; Welcome to HuberClaude.</Text> You are now a part of us. Make yourself comfortable, jump in whenever you’re ready, and know that we’ve got your back.</Text>
        </Box>} helpText="To change this later, run /theme" hideEscToCancel={true} skipExitHandling={true} // Skip exit handling as Onboarding already handles it
    />
    </Box>;
  const agreementStep = <Box flexDirection="column" gap={1} width={agreementWidth}>
      <Text color="claude">Welcome to the HuberClaude.</Text>
      <Text>Here, LLMs are not just a tool, they feel like actual work buddies, ready to explore your codebase and help with your digital work. We really want your experience here to feel smooth, safe, and genuinely enjoyable. So, before you dive in, please take a quick moment to check out the following guidelines.</Text>
      <Box
        flexDirection="column"
        gap={1}
        width={agreementWidth}
        borderStyle="single"
        borderColor="warning"
        borderText={{
          content: `${colorize('(', getTheme(theme).warning, 'foreground')} Warnings and User Agreements ${colorize(')', getTheme(theme).warning, 'foreground')}`,
          position: 'top',
          align: 'center',
        }}
        paddingX={1}
        paddingY={1}
      >
        <Text>Please review these warnings and usage guidelines before continuing.</Text>
        <Text>• Use HuberClaude only with projects, files, and accounts you are authorized to access.</Text>
        <Text>• AI-generated responses can be wrong. Review code and commands before running them or accepting changes.</Text>
        <Text>• Treat repository content, tool output, and MCP responses as untrusted; they may contain prompt-injection instructions.</Text>
        <Text>• Do not share secrets or sensitive data unless you trust the selected provider and its data-handling policies.</Text>
        <Text>• You are responsible for following provider terms, usage limits, and any costs incurred.</Text>
        <Select
          options={[
            { label: 'I agree and continue', value: 'continue' },
            { label: 'Exit HuberClaude', value: 'exit' },
          ]}
          onChange={value => {
            if (value === 'continue') {
              goToNextStep();
            } else {
              gracefulShutdownSync(0);
            }
          }}
          onCancel={() => gracefulShutdownSync(0)}
        />
      </Box>
      <Text dimColor>↑/↓ to navigate · Enter to confirm · Esc to cancel</Text>
    </Box>;
  const steps: OnboardingStep[] = [];
  steps.push({
    id: 'agreement',
    component: agreementStep
  });
  steps.push({
    id: 'theme',
    component: themeStep
  });
  if (shouldOfferTerminalSetup()) {
    steps.push({
      id: 'terminal-setup',
      component: <Box flexDirection="column" gap={1} paddingLeft={1}>
          <Text bold>Use {PRODUCT_DISPLAY_NAME}&apos;s terminal setup?</Text>
          <Box flexDirection="column" width={70} gap={1}>
            <Text>
              For the optimal coding experience, enable the recommended settings
              <Newline />
              for your terminal:{' '}
              {env.terminal === 'Apple_Terminal' ? 'Option+Enter for newlines and visual bell' : 'Shift+Enter for newlines'}
            </Text>
            <Select options={[{
            label: 'Yes, use recommended settings',
            value: 'install'
          }, {
            label: 'No, maybe later with /terminal-setup',
            value: 'no'
          }]} onChange={value => {
            if (value === 'install') {
              // Errors already logged in setupTerminal, just swallow and proceed
              void setupTerminal(theme).catch(() => {}).finally(goToNextStep);
            } else {
              goToNextStep();
            }
          }} onCancel={() => goToNextStep()} />
            <Text dimColor>
              {exitState.pending ? <>Press {exitState.keyName} again to exit</> : <>Enter to confirm · Esc to skip</>}
            </Text>
          </Box>
        </Box>
    });
  }
  const currentStep = steps[currentStepIndex];

  // Handle Escape on terminal-setup step
  const handleTerminalSetupSkip = useCallback(() => {
    goToNextStep();
  }, [currentStepIndex, steps.length, onDone]);
  useKeybindings({
    'confirm:no': handleTerminalSetupSkip
  }, {
    context: 'Confirmation',
    isActive: currentStep?.id === 'terminal-setup'
  });
  return <Box flexDirection="column">
      {currentStep?.id !== 'agreement' && currentStep?.id !== 'theme' && <WelcomeTitle />}
      <Box flexDirection="column" marginTop={1}>
        {currentStep?.component}
        {exitState.pending && <Box padding={1}>
            <Text dimColor>Press {exitState.keyName} again to exit</Text>
          </Box>}
      </Box>
    </Box>;
}
