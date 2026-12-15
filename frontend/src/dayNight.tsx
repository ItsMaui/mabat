import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useMantineColorScheme } from "@mantine/core";
import { localParts } from "./format";
import { isNight } from "./sun";

// Appearance follows the room: light by day, dark after sunset (the ops room is dimmed at night).
// The user can pin light or dark on this workstation; "auto" is the default.
export type Appearance = "auto" | "light" | "dark";
const KEY = "mabat-appearance";

function readAppearance(): Appearance {
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "dark" ? v : "auto";
}

export function resolveScheme(a: Appearance, now = new Date()): "light" | "dark" {
  if (a !== "auto") return a;
  return isNight(now, localParts(now).date) ? "dark" : "light";
}

const Ctx = createContext<{ appearance: Appearance; setAppearance: (a: Appearance) => void }>({
  appearance: "auto",
  setAppearance: () => {},
});

/** Keeps the Mantine color scheme in step with the chosen appearance (re-checked every minute). */
export function DayNightProvider({ children }: { children: ReactNode }) {
  const { setColorScheme } = useMantineColorScheme();
  const [appearance, setState] = useState<Appearance>(readAppearance);
  useEffect(() => {
    const apply = () => setColorScheme(resolveScheme(appearance));
    apply();
    if (appearance !== "auto") return;
    const id = setInterval(apply, 60_000);
    return () => clearInterval(id);
  }, [appearance, setColorScheme]);
  const setAppearance = (a: Appearance) => {
    localStorage.setItem(KEY, a);
    setState(a);
  };
  return <Ctx.Provider value={{ appearance, setAppearance }}>{children}</Ctx.Provider>;
}

export const useAppearance = () => useContext(Ctx);
