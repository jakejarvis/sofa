import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery } from "@tanstack/react-query";
import { View } from "react-native";

import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { getErrorMessage } from "@/lib/error-messages";
import { orpc } from "@/lib/orpc";
import { authClient } from "@/lib/server";
import { invalidateTitleQueries } from "@/lib/title-actions";
import { toast } from "@/lib/toast";

/**
 * Share a title with the user's group and choose whether to watch it along.
 * Watches logged on a shared title include its followers (resolved by the
 * server). Hidden when the user isn't in a group; groups are managed on the web.
 */
export function GroupShareRow({ titleId }: { titleId: string }) {
  const { t } = useLingui();
  const { data: session } = authClient.useSession();
  const { data } = useQuery({
    ...orpc.groups.titleState.queryOptions({ input: { id: titleId } }),
    enabled: !!session,
  });

  const mutationOptions = {
    onSettled: () => invalidateTitleQueries(),
    onError: (err: unknown) => toast.error(getErrorMessage(err, t`Update failed`)),
  };
  const share = useMutation(orpc.groups.share.mutationOptions(mutationOptions));
  const unshare = useMutation(orpc.groups.unshare.mutationOptions(mutationOptions));
  const setFollowing = useMutation(orpc.groups.setFollowing.mutationOptions(mutationOptions));

  const state = data?.state;
  if (!state || !session) return null;

  const { groupId, groupName } = state;
  const me = state.members.find((m) => m.id === session.user.id);
  const followerNames = state.members
    .filter((m) => m.following)
    .map((m) => m.name)
    .join(", ");
  const busy = share.isPending || unshare.isPending || setFollowing.isPending;

  return (
    <View className="bg-card border-border/50 mt-4 gap-3 rounded-xl border p-3">
      <View className="flex-row items-center gap-3">
        <View className="flex-1">
          <Text className="font-sans text-sm font-medium">
            <Trans>Share with {groupName}</Trans>
          </Text>
          <Text className="text-muted-foreground mt-0.5 text-xs">
            {state.shared && followerNames ? (
              <Trans>Watches include {followerNames}</Trans>
            ) : (
              <Trans>Watches you log will include everyone who follows it</Trans>
            )}
          </Text>
        </View>
        <Switch
          value={state.shared}
          disabled={busy}
          accessibilityLabel={t`Share with ${groupName}`}
          onValueChange={(checked) =>
            checked ? share.mutate({ groupId, titleId }) : unshare.mutate({ groupId, titleId })
          }
        />
      </View>
      {state.shared && me && (
        <View className="border-border/50 flex-row items-center gap-3 border-t pt-3">
          <Text className="flex-1 font-sans text-sm">
            <Trans>I watch this with the group</Trans>
          </Text>
          <Switch
            value={me.following}
            disabled={busy}
            accessibilityLabel={t`I watch this with the group`}
            onValueChange={(follow) =>
              setFollowing.mutate({ groupId, titleId, userId: me.id, follow })
            }
          />
        </View>
      )}
    </View>
  );
}
