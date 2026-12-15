import { Avatar } from "@mantine/core";
import { initials } from "./UserMenu";

/** Person avatar; a shift operator's own color fills the initials and rings the photo. */
export function OperatorAvatar({
  person,
  size,
}: {
  person: { full_name: string; photo_url: string | null; color?: string | null };
  size: number;
}) {
  const color = person.color ?? undefined;
  return (
    <Avatar
      src={person.photo_url}
      size={size}
      radius="xl"
      color={color ?? "cyan"}
      variant={color ? "filled" : "light"}
      style={color ? { boxShadow: `0 0 0 2px ${color}` } : undefined}
    >
      {initials(person.full_name)}
    </Avatar>
  );
}
