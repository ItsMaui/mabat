import { Button, Modal, PasswordInput, Stack } from "@mantine/core";
import { useForm } from "@mantine/form";
import { notifications } from "@mantine/notifications";
import { useMutation } from "@tanstack/react-query";
import { post } from "../api";
import { describeError } from "../errors";
import { he } from "../he";

export function ChangePasswordModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const form = useForm({
    initialValues: { current_password: "", new_password: "" },
    validate: {
      current_password: (v) => (v ? null : he.common.required),
      new_password: (v) => (v.length >= 6 ? null : "לפחות 6 תווים"),
    },
  });
  const change = useMutation({ mutationFn: (body: typeof form.values) => post<void>("/auth/password", body) });

  const close = () => {
    form.reset();
    onClose();
  };

  return (
    <Modal opened={opened} onClose={close} title={he.users.changePassword} centered>
      <form
        onSubmit={form.onSubmit((v) =>
          change.mutate(v, {
            onSuccess: () => {
              notifications.show({ color: "teal", message: he.users.passwordChanged });
              close();
            },
            onError: (e) => {
              const { field, message } = describeError(e);
              if (field === "current_password" || field === "new_password") form.setFieldError(field, message);
              else notifications.show({ color: "red", message });
            },
          }),
        )}
      >
        <Stack>
          <PasswordInput label={he.users.currentPassword} dir="ltr" autoComplete="current-password" {...form.getInputProps("current_password")} />
          <PasswordInput label={he.fields.new_password} dir="ltr" autoComplete="new-password" {...form.getInputProps("new_password")} />
          <Button type="submit" loading={change.isPending}>
            {he.common.save}
          </Button>
        </Stack>
      </form>
    </Modal>
  );
}
