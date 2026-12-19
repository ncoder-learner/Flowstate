export const FEEL = {
  coyoteTime: 0.10, jumpBufferTime: 0.11, airStrafeAcceleration: 11.5,
  grappleRange: 38, grappleAssistAngle: 0.095,
  slideJumpCarryTime: 0.18,
  slideCameraTilt: -0.045, speedFovScale: 0.22,
  windStartSpeed: 12, windFullSpeed: 19, windBasePitch: 75, windPitchRange: 190, windMaxVolume: 0.018,
  killHitstop: 0.025, bossKillSlowMotion: 0.62, sectorClearSlowMotion: 0.42, slowMotionScale: 0.24,
  critPitch: 1040, killPitchBase: 390, killPitchPerFlow: 55,
  hitFlashDuration: 0.12, hitStaggerDuration: 0.075,
  speedLineStart: 17, speedLineFull: 27, speedLineCount: 22, speedLineInnerRadius: 0.3, speedLineRadiusStep: 0.045, speedLineBaseLength: 0.08, speedLineMaxLength: 0.34, speedLineDepth: -1.35, speedLineOpacity: 0.42, speedLineDrift: 0.2,
  hitFlashEmissive: 2.4, hitFlashRestEmissive: 0.16,
  flowTier2: 2, flowTier3: 3.5, flowTier4: 5.5,
  flowDamagePerTier: 0.04, flowAbilityRegenPerTier: 1.25,
  styleSpeedThreshold: 15, styleKillScore: 90,
  killAbilityRefund: 12, aggressionHealthRefund: 4,
  // Air dash: redirects horizontal momentum along the view and ADDS speed (no cap; see
  // src/game/Momentum.ts dashBoost and skillGain). The first airDashGlideTime runs at
  // airDashGlideGravity x gravity (a short hang). airDashCarryTime drives the FOV kick and FX.
  airDashAbilityCost: 20, airDashCooldown: 1.0,
  airDashVertical: 3.0, airDashCarryTime: 0.6,
  airDashGlideTime: 0.22, airDashGlideGravity: 0.3, airDashStyleWindow: 0.8,
} as const;
