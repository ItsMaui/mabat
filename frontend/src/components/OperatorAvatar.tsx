import { Avatar } from "@mantine/core";
import { initials } from "./UserMenu";

/**
 * Person avatar. A shift operator's own color fills the initials (or rings the photo);
 * `ring` adds a separating outline in the surface color, for stacked avatars.
 */
export function OperatorAvatar({
  person,
  size,
  ring,
}: {
  person: { full_name: string; photo_url: string | null; color?: string | null };
  size: number;
  ring?: string;
}) {
  const color = person.color ?? undefined;
  const shadows = [
    person.photo_url && color ? `0 0 0 2px ${color}` : null,
    ring ? `0 0 0 ${person.photo_url && color ? 4 : 2}px ${ring}` : null,
  ].filter(Boolean);
  return (
    <Avatar
      src={person.photo_url}
      size={size}
      radius="xl"
      color={color ?? "night"}
      variant="filled"
      style={{
        boxShadow: shadows.join(", ") || undefined,
        fontFamily: "Rubik, sans-serif",
        fontSize: Math.round(size * 0.42),
      }}
      styles={{ placeholder: { fontSize: Math.round(size * 0.42), fontWeight: 600 } }}
    >
      {initials(person.full_name)}
    </Avatar>
  );
}
