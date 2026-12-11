import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { IconShare, IconShareOff, IconUsersGroup } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import type { z } from "zod";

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
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getErrorMessage } from "@/lib/error-messages";
import { orpc } from "@/lib/orpc/client";
import { invalidateTrackingQueries } from "@/lib/orpc/invalidate";
import type { LibraryFilterInput } from "@sofa/api/schemas";

type LibraryFilters = z.input<typeof LibraryFilterInput>;

/**
 * Share or stop sharing every library title matching the current filters with
 * the user's group. Hidden when the user isn't in a group.
 */
export function ShareLibraryButton({
  filters,
  matchCount,
  filtered,
}: {
  filters: LibraryFilters;
  /** How many titles the filters match (from the library list). */
  matchCount: number;
  /** Whether any filter or search is active, i.e. this isn't the whole library. */
  filtered: boolean;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const { data } = useQuery(orpc.groups.mine.queryOptions());
  const [confirm, setConfirm] = useState<"share" | "unshare" | null>(null);

  const { mutate, isPending } = useMutation(
    orpc.groups.shareLibrary.mutationOptions({
      onSuccess: async ({ changed }, { share }) => {
        toast.success(
          share
            ? plural(changed, {
                one: "Shared # title with your group",
                other: "Shared # titles with your group",
              })
            : plural(changed, {
                one: "Stopped sharing # title",
                other: "Stopped sharing # titles",
              }),
        );
        setConfirm(null);
        await invalidateTrackingQueries(queryClient);
      },
      onError: (err) => toast.error(getErrorMessage(err, t`Update failed`)),
    }),
  );

  const group = data?.group;
  if (!group) return null;
  const groupName = group.name;
  const count = matchCount;
  const titles = plural(count, { one: "# title", other: "# titles" });

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          render={
            <Button variant="outline" size="sm" disabled={count === 0}>
              <IconUsersGroup aria-hidden={true} />
              {t`Group`}
            </Button>
          }
        />
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="cursor-pointer" onClick={() => setConfirm("share")}>
            <IconShare aria-hidden={true} />
            {filtered ? t`Share these ${titles}` : t`Share all ${titles}`}
          </DropdownMenuItem>
          <DropdownMenuItem className="cursor-pointer" onClick={() => setConfirm("unshare")}>
            <IconShareOff aria-hidden={true} />
            {filtered ? t`Stop sharing these ${titles}` : t`Stop sharing all ${titles}`}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "share"
                ? t`Share ${titles} with ${groupName}?`
                : t`Stop sharing ${titles} with ${groupName}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "share" ? (
                filtered ? (
                  <Trans>
                    All titles in your library that match the current filters. Everyone in the group
                    follows them, so watches logged on them include everyone.
                  </Trans>
                ) : (
                  <Trans>
                    Your whole library. Everyone in the group follows these titles, so watches
                    logged on them include everyone.
                  </Trans>
                )
              ) : (
                <Trans>
                  New watches on these titles will only count for whoever logs them. Watches already
                  logged stay as they are.
                </Trans>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction
              variant={confirm === "unshare" ? "destructive" : "default"}
              disabled={isPending}
              onClick={() => mutate({ groupId: group.id, share: confirm === "share", filters })}
            >
              {confirm === "share" ? t`Share ${titles}` : t`Stop sharing ${titles}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
