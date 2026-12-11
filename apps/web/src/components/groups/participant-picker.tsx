import { Trans } from "@lingui/react/macro";

import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

import { PersonAvatar, type PersonSummary } from "./people-avatars";

/** Choose which group members watched along. The current user is always included. */
export function ParticipantPicker({
  members,
  selectedIds,
  onChange,
}: {
  members: PersonSummary[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}) {
  if (members.length === 0) return null;
  const selected = new Set(selectedIds);
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">
        <Trans>Watched together with</Trans>
      </legend>
      {members.map((member) => {
        const id = `participant-${member.id}`;
        return (
          <div key={member.id} className="flex items-center gap-2.5">
            <Checkbox
              id={id}
              checked={selected.has(member.id)}
              onCheckedChange={(checked) =>
                onChange(
                  checked
                    ? [...selectedIds, member.id]
                    : selectedIds.filter((other) => other !== member.id),
                )
              }
            />
            <PersonAvatar person={member} />
            <Label htmlFor={id} className="font-normal">
              {member.name}
            </Label>
          </div>
        );
      })}
    </fieldset>
  );
}
