import { c as _c } from "react-compiler-runtime";
import * as React from 'react';

// 2 second period for all pulsing animations

export function VoiceIndicator(props) {
  const $ = _c(2);
  return null;
}

// Static — the warmup window (~120ms between space #2 and activation)
// is too brief for a 1s-period shimmer to register, and a 50ms animation
// timer here runs concurrently with auto-repeat spaces arriving every
// 30-80ms, compounding re-renders during an already-busy window.
export function VoiceWarmupHint() {
  const $ = _c(1);
  return null;
}
