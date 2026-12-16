import { useState } from "react";
import { Badge, Button, Center, FileButton, Group, Loader, Modal, Stack, Text, TextInput, Title, Tooltip } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconDatabaseExport, IconDownload, IconRestore, IconTrash, IconUpload } from "@tabler/icons-react";
import { api, del, post, upload, type Backup, type BackupsResponse } from "../../api";
import { describeError } from "../../errors";
import { fmtDateTime } from "../../format";
import { he } from "../../he";
import { elapsed } from "../incidents/shared";
import list from "../works/Works.module.css";
import classes from "./Backups.module.css";

const T = he.backups;

const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function BackupsPage() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["backups"], queryFn: () => api<BackupsResponse>("/backups") });
  const [restoring, setRestoring] = useState<Backup | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["backups"] });
  const fail = (e: unknown) => notifications.show({ color: "red", autoClose: 10000, message: describeError(e).message });

  const create = useMutation({
    mutationFn: () => post<Backup>("/backups"),
    onSuccess: (b) => {
      refresh();
      notifications.show({ color: "teal", message: T.created(size(b.size)) });
    },
    onError: fail,
  });
  const send = useMutation({
    mutationFn: (f: File) => upload<Backup>("/backups/upload", f),
    onSuccess: (b) => {
      refresh();
      notifications.show({ color: "teal", message: T.uploaded(fmtDateTime(b.created_at)) });
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (name: string) => del(`/backups/${name}`),
    onSuccess: refresh,
    onError: fail,
  });

  const last = data?.backups.find((b) => b.kind !== "upload");
  const now = new Date().toISOString();

  return (
    <Stack gap="md">
      <div className={list.head}>
        <Title order={2} fz={24}>
          {T.title}
        </Title>
        <Group gap="sm" className={list.newBtn}>
          <FileButton onChange={(f) => f && send.mutate(f)} accept=".zip,application/zip">
            {(props) => (
              <Button {...props} variant="default" leftSection={<IconUpload size={18} />} loading={send.isPending}>
                {T.upload}
              </Button>
            )}
          </FileButton>
          <Button leftSection={<IconDatabaseExport size={18} />} onClick={() => create.mutate()} loading={create.isPending}>
            {T.createNow}
          </Button>
        </Group>
      </div>

      {data && (
        <div className={classes.status}>
          <div>
            <span className={classes.label}>{T.last}</span>
            <span className={classes.value}>
              {last ? `${fmtDateTime(last.created_at)} · ${T.ago(elapsed(last.created_at, now))}` : T.never}
            </span>
          </div>
          <div>
            <span className={classes.label}>{T.auto}</span>
            <span className={classes.value}>
              {data.auto_enabled ? T.autoOn(data.auto_at, data.keep_auto) : T.autoOff}
            </span>
          </div>
          <div>
            <span className={classes.label}>{T.where}</span>
            <span className={`${classes.value} ${classes.path}`} dir="ltr">{data.directory}</span>
          </div>
          <p className={classes.advice}>{T.advice}</p>
        </div>
      )}

      <div className={list.frame}>
        {isLoading || !data ? (
          <Center p="xl">
            <Loader />
          </Center>
        ) : !data.backups.length ? (
          <Text c="dimmed" ta="center" p="xl">
            {T.none}
          </Text>
        ) : (
          <table className={list.table}>
            <thead>
              <tr>
                <th>{T.cols.created}</th>
                <th>{T.cols.kind}</th>
                <th>{T.cols.size}</th>
                <th>{T.cols.content}</th>
                <th aria-label={T.cols.actions} />
              </tr>
            </thead>
            <tbody>
              {data.backups.map((b) => (
                <tr key={b.name}>
                  <td>
                    <span className="tabular">{fmtDateTime(b.created_at)}</span>
                    {b.revision !== data.revision && (
                      <Text size="xs" c="dimmed">
                        {T.otherVersion(b.revision ?? "?")}
                      </Text>
                    )}
                  </td>
                  <td>
                    <Badge variant="light" color={b.kind === "before-restore" ? "orange" : b.kind === "auto" ? "gray" : "indigo"}>
                      {T.kinds[b.kind]}
                    </Badge>
                  </td>
                  <td>
                    <span className="tabular">{size(b.size)}</span>
                  </td>
                  <td className={classes.content}>{T.content(b.rows, b.files)}</td>
                  <td>
                    <Group gap={6} justify="flex-end" wrap="nowrap">
                      <Tooltip label={T.download}>
                        <Button component="a" href={`/api/backups/${b.name}/download`} download variant="subtle" size="compact-sm"
                                leftSection={<IconDownload size={16} />}>
                          {T.download}
                        </Button>
                      </Tooltip>
                      <Button variant="subtle" color="orange" size="compact-sm" leftSection={<IconRestore size={16} />}
                              onClick={() => setRestoring(b)}>
                        {T.restore}
                      </Button>
                      <Button
                        variant="subtle"
                        color="red"
                        size="compact-sm"
                        leftSection={<IconTrash size={16} />}
                        onClick={() =>
                          modals.openConfirmModal({
                            title: T.deleteTitle,
                            children: <Text size="sm">{T.deleteConfirm(fmtDateTime(b.created_at))}</Text>,
                            labels: { confirm: T.delete, cancel: he.common.cancel },
                            confirmProps: { color: "red" },
                            onConfirm: () => remove.mutate(b.name),
                          })
                        }
                      >
                        {T.delete}
                      </Button>
                    </Group>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {restoring && <RestoreModal backup={restoring} onClose={() => setRestoring(null)} />}
    </Stack>
  );
}

function RestoreModal({ backup, onClose }: { backup: Backup; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const restore = useMutation({
    mutationFn: () => post<{ safety_backup: string }>(`/backups/${backup.name}/restore`, { confirm: true }),
    onSuccess: () => {
      notifications.show({ color: "teal", autoClose: false, message: T.restored(fmtDateTime(backup.created_at)) });
      // every cached screen is stale now
      setTimeout(() => window.location.assign("/"), 1200);
    },
    onError: (e) => notifications.show({ color: "red", autoClose: 10000, message: describeError(e).message }),
  });
  const ok = typed.trim() === T.confirmWord;
  return (
    <Modal opened onClose={onClose} title={<Text fw={700} size="lg">{T.restoreTitle}</Text>} size={560}>
      <Stack gap="md">
        <Text size="sm">{T.restoreText(fmtDateTime(backup.created_at))}</Text>
        <ul className={classes.steps}>
          <li>{T.restoreStep1}</li>
          <li>{T.restoreStep2}</li>
          <li>{T.restoreStep3}</li>
        </ul>
        <TextInput
          label={T.typeToConfirm(T.confirmWord)}
          value={typed}
          onChange={(e) => setTyped(e.currentTarget.value)}
          data-autofocus
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={restore.isPending}>
            {he.common.cancel}
          </Button>
          <Button color="orange" disabled={!ok} loading={restore.isPending} onClick={() => restore.mutate()}
                  leftSection={<IconRestore size={18} />}>
            {T.restoreGo}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
