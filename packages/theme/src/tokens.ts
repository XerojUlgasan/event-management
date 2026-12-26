/**
 * Theme colours for code that cannot read CSS variables, such as email.
 * Each name is the camelCase form of its variable in theme.css. The sync test
 * fails if a value differs, so change both files together.
 */
export const themeColors = {
  line: "#dedad7",
  schedulePine: "#233e31",
  statusDangerDark: "#882e2e",
  statusInfoText: "#345d79",
  statusSuccessDark: "#1a5c47",
  statusWarningDark: "#7d5012",
  surfaceBase: "#ffffff",
  surfaceSubtle: "#faf9f8",
  textMuted: "#71645a",
  textPrimary: "#3a3937",
} as const;
