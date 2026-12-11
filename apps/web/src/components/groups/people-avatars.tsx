import { useLingui } from "@lingui/react/macro";
import { IconUsersGroup } from "@tabler/icons-react";

import { Avatar, AvatarFallback, AvatarGroup, AvatarImage } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface PersonSummary {
  id: string;
  name: string;
  image: string | null;
}

export function PersonAvatar({
  person,
  size = "sm",
  className,
}: {
  person: PersonSummary;
  size?: "sm" | "default" | "lg";
  className?: string;
}) {
  return (
    <Avatar size={size} className={className}>
      {person.image && <AvatarImage src={person.image} alt="" />}
      <AvatarFallback className="text-[10px]">
        {person.name.charAt(0).toUpperCase() || "?"}
      </AvatarFallback>
    </Avatar>
  );
}

/** Overlapping avatars with the names in a tooltip. */
export function PeopleAvatars({
  people,
  className,
  label,
}: {
  people: PersonSummary[];
  className?: string;
  /** Accessible label; defaults to the comma-separated names. */
  label?: string;
}) {
  if (people.length === 0) return null;
  const names = people.map((p) => p.name).join(", ");
  return (
    <Tooltip>
      <TooltipTrigger
        render={<AvatarGroup className={cn("shrink-0", className)} aria-label={label ?? names} />}
      >
        {people.map((person) => (
          <PersonAvatar key={person.id} person={person} />
        ))}
      </TooltipTrigger>
      <TooltipContent>{names}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Marks a title shared with the user's group: a group icon plus the other
 * members who follow it. `sharedWith` is null for titles that aren't shared.
 */
export function SharedBadge({
  sharedWith,
  className,
}: {
  sharedWith: PersonSummary[] | null | undefined;
  className?: string;
}) {
  const { t } = useLingui();
  if (!sharedWith) return null;
  const names = sharedWith.map((p) => p.name).join(", ");
  const label = names ? t`Shared with your group: ${names}` : t`Shared with your group`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn("text-muted-foreground flex shrink-0 items-center gap-1", className)}
          />
        }
      >
        <span className="sr-only">{label}</span>
        <IconUsersGroup aria-hidden={true} className="size-3.5" />
        {sharedWith.length > 0 && (
          <AvatarGroup aria-hidden={true} className="-space-x-1.5">
            {sharedWith.map((person) => (
              <PersonAvatar
                key={person.id}
                person={person}
                className="data-[size=sm]:size-4 [&_[data-slot=avatar-fallback]]:text-[8px]"
              />
            ))}
          </AvatarGroup>
        )}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
