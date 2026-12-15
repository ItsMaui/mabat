import { Avatar, Button, FileButton, Group, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { IconTrash, IconUpload } from "@tabler/icons-react";
import { del, upload, type Person } from "../../api";
import { initials } from "../../components/UserMenu";
import { describeError } from "../../errors";
import { he } from "../../he";

export function PhotoSection({ person, canWrite }: { person: Person; canWrite: boolean }) {
  const qc = useQueryClient();
  const done = {
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["list"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      qc.invalidateQueries({ queryKey: ["shifts"] });
    },
    onError: (e: unknown) => notifications.show({ color: "red", message: describeError(e).message }),
  };
  const up = useMutation({ mutationFn: (f: File) => upload<Person>(`/people/${person.id}/photo`, f), ...done });
  const rm = useMutation({ mutationFn: () => del<Person>(`/people/${person.id}/photo`), ...done });

  if (person.category !== "shift_operator") return null;
  return (
    <Stack gap={6} mt="md">
      <Text fw={500} size="sm">
        {he.people.photo}
      </Text>
      <Group>
        <Avatar src={person.photo_url} size={96} radius="md" color="night">
          {initials(person.full_name)}
        </Avatar>
        {canWrite && (
          <Stack gap={6}>
            <FileButton onChange={(f) => f && up.mutate(f)} accept="image/png,image/jpeg,image/webp">
              {(props) => (
                <Button {...props} variant="light" leftSection={<IconUpload size={16} />} loading={up.isPending}>
                  {he.people.uploadPhoto}
                </Button>
              )}
            </FileButton>
            {person.photo_url && (
              <Button
                variant="subtle"
                color="red"
                leftSection={<IconTrash size={16} />}
                onClick={() => rm.mutate()}
                loading={rm.isPending}
              >
                {he.people.removePhoto}
              </Button>
            )}
            <Text size="xs" c="dimmed">
              {he.people.photoHint}
            </Text>
          </Stack>
        )}
      </Group>
    </Stack>
  );
}
