import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { IconUsersGroup } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { PeopleAvatars, PersonAvatar } from "@/components/groups/people-avatars";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { useSession } from "@/lib/auth/client";
import { getErrorMessage } from "@/lib/error-messages";
import { orpc } from "@/lib/orpc/client";
import { invalidateTrackingQueries } from "@/lib/orpc/invalidate";

import { useTitleContext } from "./title-context";

/** The title's group state: sharing, who follows it, and catching members up. */
export function useTitleGroupState() {
  const { titleId } = useTitleContext();
  const { data: session } = useSession();
  const { data } = useQuery({
    ...orpc.groups.titleState.queryOptions({ input: { id: titleId } }),
    enabled: !!session,
  });
  return data?.state ?? null;
}

export function TitleGroupButton() {
  const { t } = useLingui();
  const { titleId, titleType, titleName } = useTitleContext();
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  const state = useTitleGroupState();

  const onError = (fallback: string) => (err: unknown) =>
    toast.error(getErrorMessage(err, fallback));
  const refresh = () => invalidateTrackingQueries(queryClient);

  const share = useMutation(
    orpc.groups.share.mutationOptions({ onSettled: refresh, onError: onError(t`Update failed`) }),
  );
  const unshare = useMutation(
    orpc.groups.unshare.mutationOptions({ onSettled: refresh, onError: onError(t`Update failed`) }),
  );
  const setFollowing = useMutation(
    orpc.groups.setFollowing.mutationOptions({
      onSettled: refresh,
      onError: onError(t`Update failed`),
    }),
  );
  const catchUp = useMutation(
    orpc.groups.catchUp.mutationOptions({
      onSuccess: ({ added }) =>
        toast.success(
          titleType === "tv"
            ? t`Caught up — marked ${plural(added, { one: "# episode", other: "# episodes" })} as watched`
            : t`Marked as watched`,
        ),
      onSettled: refresh,
      onError: onError(t`Failed to catch up`),
    }),
  );

  if (!state || !session) return null;
  const { groupId, groupName } = state;
  const busy = share.isPending || unshare.isPending;
  const followers = state.members.filter((m) => m.following);

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="lg"
            className="h-9 rounded-lg px-3 text-sm active:scale-[0.97]"
            aria-label={state.shared ? t`Shared with ${groupName}` : t`Share with group`}
          />
        }
      >
        <IconUsersGroup aria-hidden={true} className="size-3.5" />
        {state.shared && followers.length > 0 ? (
          <PeopleAvatars people={followers} className="-my-1" />
        ) : (
          <Trans>Share</Trans>
        )}
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Label htmlFor="share-with-group" className="text-sm font-medium">
              <Trans>Share with {groupName}</Trans>
            </Label>
            <p className="text-muted-foreground mt-1 text-xs">
              <Trans>Watches logged on a shared title include everyone who follows it.</Trans>
            </p>
          </div>
          <Switch
            id="share-with-group"
            checked={state.shared}
            disabled={busy}
            onCheckedChange={(checked) =>
              checked ? share.mutate({ groupId, titleId }) : unshare.mutate({ groupId, titleId })
            }
          />
        </div>

        {state.shared && (
          <ul className="space-y-3" aria-label={t`Members`}>
            {state.members.map((member) => {
              const isMe = member.id === session.user.id;
              const { name: memberName, watched, total } = member;
              const progress =
                titleType === "tv"
                  ? t`${watched} of ${total} episodes`
                  : member.watched > 0
                    ? t`Watched`
                    : t`Not watched`;
              return (
                <li key={member.id} className="space-y-1.5">
                  <div className="flex items-center gap-2.5">
                    <PersonAvatar person={member} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm">
                        {isMe ? <Trans>{memberName} (you)</Trans> : memberName}
                      </div>
                      <div className="text-muted-foreground text-xs">{progress}</div>
                    </div>
                    <Switch
                      size="sm"
                      aria-label={
                        isMe
                          ? t`I watch ${titleName} with the group`
                          : t`${memberName} watches ${titleName} with the group`
                      }
                      checked={member.following}
                      disabled={setFollowing.isPending}
                      onCheckedChange={(follow) =>
                        setFollowing.mutate({ groupId, titleId, userId: member.id, follow })
                      }
                    />
                  </div>
                  {member.catchUpCount > 0 && (
                    <Button
                      size="xs"
                      variant="secondary"
                      className="ms-8"
                      disabled={catchUp.isPending}
                      onClick={() => catchUp.mutate({ groupId, titleId, userId: member.id })}
                    >
                      {titleType === "tv"
                        ? t`Catch up (${plural(member.catchUpCount, { one: "# episode", other: "# episodes" })})`
                        : t`Mark as watched with the group`}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {state.shared && (
          <p className="text-muted-foreground text-xs">
            <Trans>The switch next to each member decides whether new watches include them.</Trans>
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
