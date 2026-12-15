import { ColorInput, NumberInput, PasswordInput, SegmentedControl, Select, Stack, Switch, Text, TextInput } from "@mantine/core";
import type { UseFormReturnType } from "@mantine/form";
import { he } from "../../he";

export type Values = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface FieldDef {
  key: string;
  label?: string; // defaults to he.fields[key]
  kind: "text" | "select" | "segmented" | "time" | "number" | "switch" | "password" | "color";
  options?: { value: string; label: string }[];
  swatches?: string[]; // kind "color"
  required?: boolean;
  ltr?: boolean;
  placeholder?: string;
  description?: string;
  visible?: (v: Values) => boolean;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function validateFields(fields: FieldDef[]) {
  return (values: Values) => {
    const errors: Record<string, string> = {};
    for (const f of fields) {
      if (f.visible && !f.visible(values)) continue;
      const v = values[f.key];
      const empty = v === null || v === undefined || (typeof v === "string" && v.trim() === "");
      if (f.required && empty) errors[f.key] = he.common.required;
      else if (f.kind === "time" && !empty && !TIME_RE.test(v)) errors[f.key] = he.common.invalidTime;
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
