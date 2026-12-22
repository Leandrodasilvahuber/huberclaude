import { registerBatchSkill } from './batch.js'
import { registerDebugSkill } from './debug.js'
import { registerKeybindingsSkill } from './keybindings.js'
import { registerLoopSkill } from './loop.js'
import { registerPdfSkill } from './pdf.js'
import { registerSimplifySkill } from './simplify.js'
import { registerSkillDoctorSkill } from './skillDoctor.js'
import { registerLessPermissionPromptsSkill } from './lessPermissionPrompts.js'
import { registerDatavizSkill } from './dataviz.js'
import { registerUpdateConfigSkill } from './updateConfig.js'

/**
 * Initialize all bundled skills.
 * Called at startup to register skills that ship with the CLI.
 *
 * To add a new bundled skill:
 * 1. Create a new file in src/skills/bundled/ (e.g., myskill.ts)
 * 2. Export a register function that calls registerBundledSkill()
 * 3. Import and call that function here
 */
export function initBundledSkills(): void {
  registerUpdateConfigSkill()
  registerKeybindingsSkill()
  registerDebugSkill()
  registerSimplifySkill()
  registerPdfSkill()
  registerBatchSkill()
  registerSkillDoctorSkill()
  registerLessPermissionPromptsSkill()
  registerDatavizSkill()
  // /loop's isEnabled delegates to isKairosCronEnabled() — registered
  // unconditionally so the static import is bundled; visibility is gated
  // at runtime by the isEnabled callback.
  registerLoopSkill()
}
