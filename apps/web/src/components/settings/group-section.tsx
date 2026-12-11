import { Trans, useLingui } from "@lingui/react/macro";
import {
  IconCheck,
  IconCopy,
  IconDoorExit,
  IconLink,
  IconPencil,
  IconUserMinus,
  IconX,
} from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { PersonAvatar } from "@/components/groups/people-avatars";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { getErrorMessage } from "@/lib/error-messages";
import { orpc } from "@/lib/orpc/client";
import type { GroupOutputType } from "@sofa/api/schemas";
import { formatDate } from "@sofa/i18n/format";

export function inviteLink(token: string) {
  return `${window.location.origin}/join/${encodeURIComponent(token)}`;
}

export function GroupSection({ currentUserId }: { currentUserId: string }) {
  const groupQuery = useQuery(orpc.groups.mine.queryOptions());
  const group = groupQuery.data?.group ?? null;

  return (
    <Card>
      <CardContent className="space-y-4">
        {group ? <GroupDetails group={group} currentUserId={currentUserId} /> : <CreateGroup />}
      </CardContent>
    </Card>
  );
}

function useInvalidateGroups() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: orpc.groups.key() });
}

function CreateGroup() {
  const { t } = useLingui();
  const invalidate = useInvalidateGroups();
  const [name, setName] = useState("");
  const { mutate, isPending } = useMutation(
    orpc.groups.create.mutationOptions({
      onSuccess: async () => {
        toast.success(t`Group created`);
        setName("");
        await invalidate();
      },
      onError: (err) => toast.error(getErrorMessage(err, t`Failed to create group`)),
    }),
  );

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) mutate({ name: name.trim() });
      }}
    >
      <div>
        <CardTitle>
          <Trans>Group</Trans>
        </CardTitle>
        <CardDescription className="mt-1">
          <Trans>
            Watch together with people you trust. Shows you share with your group are tracked for
            everyone who follows them.
          </Trans>
        </CardDescription>
      </div>
      <div className="flex gap-2">
        <Label htmlFor="group-name" className="sr-only">
          <Trans>Group name</Trans>
        </Label>
        <Input
          id="group-name"
          value={name}
          maxLength={100}
          placeholder={t`Group name, e.g. "Couch crew"`}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" disabled={isPending || !name.trim()}>
          <Trans>Create group</Trans>
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        <Trans>To join an existing group, open an invite link from one of its members.</Trans>
      </p>
    </form>
  );
}

function GroupDetails({ group, currentUserId }: { group: GroupOutputType; currentUserId: string }) {
  const { t } = useLingui();
  const invalidate = useInvalidateGroups();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(group.name);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const groupName = group.name;
  const removingName = removing?.name ?? "";

  const rename = useMutation(
    orpc.groups.rename.mutationOptions({
      onSuccess: async () => {
        setEditing(false);
        await invalidate();
      },
      onError: (err) => toast.error(getErrorMessage(err, t`Update failed`)),
    }),
  );
  const leave = useMutation(
    orpc.groups.leave.mutationOptions({
      onSuccess: async () => {
        toast.success(t`You left the group`);
        await invalidate();
      },
      onError: (err) => toast.error(getErrorMessage(err, t`Failed to leave the group`)),
    }),
  );
  const removeMember = useMutation(
    orpc.groups.removeMember.mutationOptions({
      onSuccess: async () => {
        setRemoving(null);
        await invalidate();
      },
      onError: (err) => toast.error(getErrorMessage(err, t`Failed to remove member`)),
    }),
  );

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        {editing ? (
          <form
            className="flex flex-1 gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) rename.mutate({ groupId: group.id, name: name.trim() });
            }}
          >
            <Input
              aria-label={t`Group name`}
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
            />
            <Button
              type="submit"
              size="icon"
              aria-label={t`Save`}
              disabled={rename.isPending || !name.trim()}
            >
              <IconCheck aria-hidden={true} />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={t`Cancel`}
              onClick={() => {
                setName(group.name);
                setEditing(false);
              }}
            >
              <IconX aria-hidden={true} />
            </Button>
          </form>
        ) : (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <CardTitle className="truncate">{group.name}</CardTitle>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t`Rename group`}
                onClick={() => setEditing(true)}
              >
                <IconPencil aria-hidden={true} />
              </Button>
            </div>
            <CardDescription className="mt-1">
              <Trans>
                Every member can share shows, invite people and manage the group. Share a show from
                its page.
              </Trans>
            </CardDescription>
          </div>
        )}
      </div>

      <ul className="space-y-2" aria-label={t`Members`}>
        {group.members.map((member) => {
          const joined = formatDate(member.joinedAt);
          const memberName = member.name;
          return (
            <li key={member.id} className="flex items-center gap-3">
              <PersonAvatar person={member} size="default" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 truncate text-sm font-medium">
                  {member.name}
                  {member.id === currentUserId && (
                    <Badge variant="secondary">
                      <Trans>You</Trans>
                    </Badge>
                  )}
                </div>
                <div className="text-muted-foreground text-xs">
                  <Trans>Joined {joined}</Trans>
                </div>
              </div>
              {member.id !== currentUserId && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t`Remove ${memberName} from the group`}
                  onClick={() => setRemoving({ id: member.id, name: member.name })}
                >
                  <IconUserMinus aria-hidden={true} />
                </Button>
              )}
            </li>
          );
        })}
      </ul>

      <AutoShare
        groupId={group.id}
        enabled={group.members.find((m) => m.id === currentUserId)?.autoShare ?? false}
      />

      <Invites groupId={group.id} />

      <div className="border-border/50 flex justify-end border-t pt-4">
        <Button variant="outline" size="sm" onClick={() => setConfirmLeave(true)}>
          <IconDoorExit aria-hidden={true} />
          <Trans>Leave group</Trans>
        </Button>
      </div>

      <AlertDialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Leave {groupName}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                You keep your watch history, including what you watched together. Shared shows will
                no longer include you by default. If you are the last member, the group is deleted.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={leave.isPending}
              onClick={() => leave.mutate({ groupId: group.id })}
            >
              <Trans>Leave group</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Remove {removingName} from the group?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>They keep their watch history. They can rejoin with a new invite link.</Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={removeMember.isPending}
              onClick={() =>
                removing && removeMember.mutate({ groupId: group.id, userId: removing.id })
              }
            >
              <Trans>Remove</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function AutoShare({ groupId, enabled }: { groupId: string; enabled: boolean }) {
  const { t } = useLingui();
  const invalidate = useInvalidateGroups();
  const { mutate, isPending, variables } = useMutation(
    orpc.groups.setAutoShare.mutationOptions({
      onSuccess: () => invalidate(),
      onError: (err) => toast.error(getErrorMessage(err, t`Failed to update setting`)),
    }),
  );
  // Show the new state while the change is saved.
  const checked = isPending && variables ? variables.enabled : enabled;

  return (
    <div className="border-border/50 flex items-center justify-between gap-4 border-t pt-4">
      <div>
        <Label htmlFor="group-auto-share" className="text-sm font-medium">
          <Trans>Automatically share new shows with the group</Trans>
        </Label>
        <div className="text-muted-foreground text-xs">
          <Trans>
            Shows you add to your library from now on are shared with everyone in the group.
          </Trans>
        </div>
      </div>
      <Switch
        id="group-auto-share"
        checked={checked}
        disabled={isPending}
        onCheckedChange={(value) => mutate({ groupId, enabled: value })}
      />
    </div>
  );
}

function Invites({ groupId }: { groupId: string }) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const invitesQuery = useQuery(orpc.groups.invites.queryOptions({ input: { groupId } }));
  const [created, setCreated] = useState<{ link: string; expiresAt: string } | null>(null);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: orpc.groups.invites.key({ input: { groupId } }) });

  const create = useMutation(
    orpc.groups.createInvite.mutationOptions({
      onSuccess: async (invite) => {
        setCreated({ link: inviteLink(invite.token), expiresAt: invite.expiresAt });
        await refresh();
      },
      onError: (err) => toast.error(getErrorMessage(err, t`Failed to create invite`)),
    }),
  );
  const revoke = useMutation(
    orpc.groups.revokeInvite.mutationOptions({
      onSuccess: () => refresh(),
      onError: (err) => toast.error(getErrorMessage(err, t`Failed to revoke invite`)),
    }),
  );

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      toast.success(t`Invite link copied`);
    } catch {
      toast.error(t`Couldn't copy the link`);
    }
  }

  const invites = invitesQuery.data?.items ?? [];

  return (
    <div className="border-border/50 space-y-3 border-t pt-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-medium">
            <Trans>Invite links</Trans>
          </div>
          <div className="text-muted-foreground text-xs">
            <Trans>Each link works once and expires after 7 days.</Trans>
          </div>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={create.isPending}
          onClick={() => create.mutate({ groupId })}
        >
          <IconLink aria-hidden={true} />
          <Trans>Create invite link</Trans>
        </Button>
      </div>

      {created && (
        <div className="bg-muted/40 space-y-2 rounded-lg p-3">
          <div className="flex gap-2">
            <Input
              readOnly
              value={created.link}
              aria-label={t`Invite link`}
              className="font-mono"
            />
            <Button size="icon" aria-label={t`Copy invite link`} onClick={() => copy(created.link)}>
              <IconCopy aria-hidden={true} />
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">
            <Trans>
              Send this link to the person you want to invite. It is only shown now; if you lose it,
              revoke it and create a new one.
            </Trans>
          </p>
        </div>
      )}

      {invites.length > 0 && (
        <ul className="space-y-1.5">
          {invites.map((invite) => {
            const createdOn = formatDate(invite.createdAt);
            const expires = formatDate(invite.expiresAt);
            return (
              <li key={invite.id} className="flex items-center justify-between gap-3 text-xs">
                <span className="text-muted-foreground">
                  <Trans>
                    Unused link, created {createdOn}, expires {expires}
                  </Trans>
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={revoke.isPending}
                  onClick={() => {
                    revoke.mutate({ groupId, inviteId: invite.id });
                    setCreated(null);
                  }}
                >
                  <Trans>Revoke</Trans>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
