/**
 * Semantic theme colors for email and other code that cannot read CSS variables.
 * Keep the existing property names for email consumers. The sync test resolves
 * each property against its semantic token in theme.css.
 */
export const themeColors = {
  line: "#e6e2dd",
  schedulePine: "#233e31",
  statusDangerDark: "#943230",
  statusInfoText: "#295c84",
  statusSuccessDark: "#186933",
  statusWarningDark: "#7f4a00",
  surfaceBase: "#ffffff",
  surfaceSubtle: "#fbfaf8",
  textMuted: "#6f675f",
  textPrimary: "#3b3936",
} as const;
