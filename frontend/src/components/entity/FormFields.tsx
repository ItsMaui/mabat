import { ColorInput, NumberInput, PasswordInput, SegmentedControl, Select, Stack, Switch, Text, TextInput } from "@mantine/core";
import { DateTimePicker } from "@mantine/dates";
import type { UseFormReturnType } from "@mantine/form";
import { fromPickerDateTime, toPickerDateTime } from "../../format";
import { he } from "../../he";

export type Values = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface FieldDef {
  key: string;
  label?: string; // defaults to he.fields[key]
  // grid: נ.צ (ITM "EEEEEE/NNNNNN"); datetime: naive "YYYY-MM-DDTHH:MM" (Israel time, read by the server)
  kind: "text" | "select" | "segmented" | "time" | "number" | "switch" | "password" | "color" | "grid" | "datetime";
  options?: { value: string; label: string }[];
  swatches?: string[]; // kind "color"
  required?: boolean;
  ltr?: boolean;
  placeholder?: string;
  description?: string;
  visible?: (v: Values) => boolean;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Same rule as the server (app/validation.py: normalize_grid_ref). */
export const GRID_RE = /^\s*(\d{6})\s*[/,\s]\s*(\d{6})\s*$/;
export function parseGrid(v: string | null | undefined): [number, number] | null {
  const m = GRID_RE.exec(v ?? "");
  if (!m) return null;
  const [e, n] = [Number(m[1]), Number(m[2])];
  return e >= 100000 && e <= 350000 && n >= 350000 && n <= 900000 ? [e, n] : null;
}

export function validateFields(fields: FieldDef[]) {
  return (values: Values) => {
    const errors: Record<string, string> = {};
    for (const f of fields) {
      if (f.visible && !f.visible(values)) continue;
      const v = values[f.key];
      const empty = v === null || v === undefined || (typeof v === "string" && v.trim() === "");
      if (f.required && empty) errors[f.key] = he.common.required;
      else if (f.kind === "time" && !empty && !TIME_RE.test(v)) errors[f.key] = he.common.invalidTime;
      else if (f.kind === "grid" && !empty && !parseGrid(v)) errors[f.key] = he.grid.invalid;
    }
    return errors;
  };
}

export function FormFields({ fields, form }: { fields: FieldDef[]; form: UseFormReturnType<Values> }) {
  return (
    <Stack gap="sm">
      {fields
        .filter((f) => !f.visible || f.visible(form.values))
        .map((f) => {
          const label = f.label ?? he.fields[f.key] ?? f.key;
          const common = {
            label,
            withAsterisk: f.required,
            description: f.description,
            placeholder: f.placeholder,
          };
          switch (f.kind) {
            case "select":
              return (
                <Select
                  key={f.key} {...common}
                  {...form.getInputProps(f.key)}
                  data={f.options ?? []}
                  searchable
                  clearable={!f.required}
                  nothingFoundMessage="—"
                  comboboxProps={{ withinPortal: true }}
                />
              );
            case "segmented":
              return (
                <Stack gap={4} key={f.key}>
                  <Text size="sm" fw={500}>
                    {label}
                  </Text>
                  <SegmentedControl {...form.getInputProps(f.key)} data={f.options ?? []} fullWidth />
                </Stack>
              );
            case "switch":
              return <Switch key={f.key} {...common} {...form.getInputProps(f.key, { type: "checkbox" })} mt={4} />;
            case "number":
              return <NumberInput key={f.key} {...common} {...form.getInputProps(f.key)} allowDecimal={false} />;
            case "password":
              return <PasswordInput key={f.key} {...common} {...form.getInputProps(f.key)} dir="ltr" autoComplete="new-password" />;
            case "time":
              return (
                <TextInput key={f.key} {...common} {...form.getInputProps(f.key)} dir="ltr" placeholder="HH:MM" maxLength={5} w={140} />
              );
            case "grid":
              return (
                <TextInput
                  key={f.key}
                  {...common}
                  description={f.description ?? he.grid.hint}
                  placeholder={he.grid.placeholder}
                  {...form.getInputProps(f.key)}
                  dir="ltr"
                  maxLength={20}
                  w={260}
                />
              );
            case "datetime": {
              const v = form.values[f.key] as string | null;
              return (
                <DateTimePicker
                  key={f.key}
                  {...common}
                  value={v ? toPickerDateTime(v) : null}
                  onChange={(d) => form.setFieldValue(f.key, d ? fromPickerDateTime(d) : null)}
                  error={form.errors[f.key]}
                  valueFormat="DD/MM/YYYY HH:mm"
                  locale="he"
                  firstDayOfWeek={0}
                  clearable
                  w={260}
                />
              );
            }
            case "color":
              return (
                <ColorInput
                  key={f.key} {...common}
                  {...form.getInputProps(f.key)}
                  format="hex"
                  swatches={f.swatches}
                  swatchesPerRow={7}
                  withPicker={false}
                  disallowInput
                  dir="ltr"
                  w={220}
                />
              );
            default:
              return <TextInput key={f.key} {...common} {...form.getInputProps(f.key)} dir={f.ltr ? "ltr" : undefined} />;
          }
        })}
    </Stack>
  );
}
