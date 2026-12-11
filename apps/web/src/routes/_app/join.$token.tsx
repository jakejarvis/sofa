import { Trans, useLingui } from "@lingui/react/macro";
import { IconUsersGroup } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { PeopleAvatars } from "@/components/groups/people-avatars";
import { SharedTitlesReview } from "@/components/groups/shared-titles-review";
import { RouteError } from "@/components/route-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { getErrorMessage } from "@/lib/error-messages";
import { orpc } from "@/lib/orpc/client";

export const Route = createFileRoute("/_app/join/$token")({
  head: () => ({ meta: [{ title: "Join a group — Sofa" }] }),
  errorComponent: RouteError,
  component: JoinGroupPage,
});

function JoinGroupPage() {
  const { t } = useLingui();
  const { token } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [joinedGroupId, setJoinedGroupId] = useState<string | null>(null);

  const previewQuery = useQuery({
    ...orpc.groups.previewInvite.queryOptions({ input: { token } }),
    retry: false,
    // Joining uses the invite up; don't refetch it into an "invalid" state.
    enabled: joinedGroupId === null,
  });

  const join = useMutation(
    orpc.groups.acceptInvite.mutationOptions({
      onSuccess: async (group) => {
        const groupName = group.name;
        toast.success(t`You joined ${groupName}`);
        setJoinedGroupId(group.id);
        await queryClient.invalidateQueries({ queryKey: orpc.groups.mine.key() });
      },
      onError: (err) => toast.error(getErrorMessage(err, t`Failed to join the group`)),
    }),
  );

  const done = () => void navigate({ to: "/dashboard" });
  const preview = previewQuery.data;
  const previewName = preview?.group.name ?? "";
  const reviewGroupId = joinedGroupId ?? (preview?.alreadyMember ? preview.group.id : null);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center gap-2">
        <IconUsersGroup aria-hidden={true} className="text-primary size-5" />
        <h1 className="font-display text-2xl tracking-tight">
          {reviewGroupId ? <Trans>Shared with your group</Trans> : <Trans>Join a group</Trans>}
        </h1>
      </div>

      {reviewGroupId ? (
        <>
          <p className="text-muted-foreground text-sm">
            <Trans>
              Choose what to do with each show the group shares. You can change this later on the
              show's page.
            </Trans>
          </p>
          <SharedTitlesReview groupId={reviewGroupId} onDone={done} />
        </>
      ) : previewQuery.isPending ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : previewQuery.isError || !preview ? (
        <Card>
          <CardContent className="space-y-4 text-center">
            <p className="text-sm">
              {getErrorMessage(previewQuery.error, t`This invite link can't be used.`)}
            </p>
            <p className="text-muted-foreground text-xs">
              <Trans>Ask a member of the group for a new link.</Trans>
            </p>
            <Link to="/dashboard" className="text-primary text-sm hover:underline">
              <Trans>Back to the dashboard</Trans>
            </Link>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="space-y-5">
            <div className="space-y-2 text-center">
              <PeopleAvatars people={preview.group.members} className="justify-center" />
              <p className="text-lg font-medium">{preview.group.name}</p>
              <p className="text-muted-foreground text-sm">
                {preview.group.members.map((m) => m.name).join(", ")}
              </p>
            </div>
            <p className="text-muted-foreground text-sm">
              <Trans>
                Members of a group can share shows with each other. Watches logged on a shared show
                count for everyone following it. Every member can manage the group, so only join
                groups of people you trust.
              </Trans>
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={done}>
                <Trans>Not now</Trans>
              </Button>
              <Button disabled={join.isPending} onClick={() => join.mutate({ token })}>
                <Trans>Join {previewName}</Trans>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
