import { createTheme, type CSSVariablesResolver, type MantineColorsTuple } from "@mantine/core";

// "Day and night": an indigo night sky for the shell, sun amber for "now", and a light appearance by
// day that turns dark after sunset (see useDayNight). Fonts are bundled (@fontsource), never fetched.
const night: MantineColorsTuple = [
  "#eef0fb", "#dde1f6", "#b8bfec", "#929ce2", "#717dd9", "#5b68d3", "#4a56c2", "#3a46ad", "#313c96", "#262f7c",
];
const sun: MantineColorsTuple = [
  "#fff6e6", "#ffecc8", "#fdd68f", "#f9c05a", "#f5ad35", "#ef9f2b", "#d9881a", "#b06c0f", "#8a5300", "#6b4000",
];
// cool-tinted greys so the light theme never reads as neutral office grey
const gray: MantineColorsTuple = [
  "#f4f6fb", "#eceff6", "#e1e5ef", "#d3d8e6", "#b9c0d4", "#9aa1ba", "#6a7192", "#4f5677", "#3a4160", "#151a33",
];
// dark appearance: indigo night, not black
const dark: MantineColorsTuple = [
  "#e8eaf7", "#c6cae6", "#949bc0", "#6f76a0", "#343a62", "#2a2f52", "#1c2140", "#151933", "#0d1022", "#090c1c",
];

export const theme = createTheme({
  fontFamily: "Assistant, system-ui, sans-serif",
  fontFamilyMonospace: "ui-monospace, monospace",
  headings: {
    fontFamily: "Rubik, Assistant, system-ui, sans-serif",
    fontWeight: "600",
  },
  colors: { night, sun, gray, dark },
  primaryColor: "night",
  primaryShade: { light: 7, dark: 3 },
  autoContrast: true,
  defaultRadius: "md",
  cursorType: "pointer",
  components: {
    Button: { defaultProps: { fw: 500 } },
    Paper: { defaultProps: { radius: "lg" } },
    Badge: { defaultProps: { radius: "sm" } },
  },
});

export const cssResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: {
    "--mantine-color-body": "#ffffff",
    "--mantine-color-text": "#151a33",
    "--mantine-color-dimmed": "#6a7192",
    "--mantine-color-default-border": "#dfe3ee",
  },
  dark: {
    "--mantine-color-body": "#151933",
    "--mantine-color-text": "#e8eaf7",
    "--mantine-color-dimmed": "#949bc0",
    "--mantine-color-default-border": "#2a2f52",
  },
});
