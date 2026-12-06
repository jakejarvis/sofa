import { Trans, useLingui } from "@lingui/react/macro";
import { IconMovie } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { getErrorMessage } from "@/lib/error-messages";
import { orpc } from "@/lib/orpc/client";
import { invalidateTrackingQueries } from "@/lib/orpc/invalidate";
import { thumbHashToUrl } from "@/lib/thumbhash";
import type { SharedTitleChoiceType } from "@sofa/api/schemas";

/**
 * After joining a group: decide per shared title whether you are caught up
 * with the group, want it on your watchlist, or aren't interested.
 */
export function SharedTitlesReview({ groupId, onDone }: { groupId: string; onDone: () => void }) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const sharedQuery = useQuery(orpc.groups.sharedTitles.queryOptions({ input: { groupId } }));
  const [choices, setChoices] = useState<Record<string, SharedTitleChoiceType>>({});

  const { mutate, isPending } = useMutation(
    orpc.groups.reviewSharedTitles.mutationOptions({
      onSuccess: async () => {
        toast.success(t`Your library is up to date with the group`);
        await invalidateTrackingQueries(queryClient);
        onDone();
      },
      onError: (err) => toast.error(getErrorMessage(err, t`Failed to save your choices`)),
    }),
  );

  if (sharedQuery.isPending) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-16 w-full rounded-xl" />
        <Skeleton className="h-16 w-full rounded-xl" />
      </div>
    );
  }

  const items = sharedQuery.data?.items ?? [];
  if (items.length === 0) {
    return (
      <div className="space-y-4 text-center">
        <p className="text-muted-foreground text-sm">
          <Trans>The group hasn't shared anything yet. Share a show from its page.</Trans>
        </p>
        <Button onClick={onDone}>
          <Trans>Continue</Trans>
        </Button>
      </div>
    );
  }

  const choiceFor = (titleId: string): SharedTitleChoiceType => choices[titleId] ?? "watchlist";
  const setAll = (choice: SharedTitleChoiceType) =>
    setChoices(Object.fromEntries(items.map((i) => [i.title.id, choice])));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">
          <Trans>Set all to:</Trans>
        </span>
        <Button size="sm" variant="outline" onClick={() => setAll("caught_up")}>
          <Trans>Caught up</Trans>
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAll("watchlist")}>
          <Trans>Watchlist</Trans>
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAll("not_interested")}>
          <Trans>Not interested</Trans>
        </Button>
      </div>

      <ul className="space-y-2">
        {items.map((item) => {
          const { groupWatched, total, myWatched } = item;
          const titleName = item.title.title;
          const progress =
            item.title.type === "tv"
              ? t`Group: ${groupWatched} of ${total} episodes · You: ${myWatched}`
              : item.groupWatched > 0
                ? item.myWatched > 0
                  ? t`Watched by the group and you`
                  : t`Watched by the group`
                : t`Not watched yet`;
          return (
            <li
              key={item.title.id}
              className="bg-card/40 flex flex-wrap items-center gap-3 rounded-xl p-3 ring-1 ring-white/[0.06]"
            >
              <div className="relative h-[60px] w-10 shrink-0 overflow-hidden rounded-md">
                {item.title.posterPath ? (
                  <img
                    src={item.title.posterPath}
                    alt=""
                    className="size-full object-cover"
                    loading="lazy"
                    {...(item.title.posterThumbHash
                      ? {
                          style: {
                            background: `url(${thumbHashToUrl(item.title.posterThumbHash)}) center/cover`,
                          },
                        }
                      : {})}
                  />
                ) : (
                  <div className="bg-muted flex size-full items-center justify-center">
                    <IconMovie aria-hidden={true} className="text-muted-foreground size-4" />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{item.title.title}</div>
                <div className="text-muted-foreground text-xs">{progress}</div>
              </div>
              <ToggleGroup
                aria-label={t`Choice for ${titleName}`}
                value={[choiceFor(item.title.id)]}
                onValueChange={(values) => {
                  const next = values.find((v) => v !== choiceFor(item.title.id));
                  if (next === "caught_up" || next === "watchlist" || next === "not_interested") {
                    setChoices((prev) => ({ ...prev, [item.title.id]: next }));
                  }
                }}
                variant="outline"
                size="sm"
              >
                <ToggleGroupItem value="caught_up" disabled={item.catchUpCount === 0}>
                  {t`Caught up`}
                </ToggleGroupItem>
                <ToggleGroupItem value="watchlist">{t`Watchlist`}</ToggleGroupItem>
                <ToggleGroupItem value="not_interested">{t`Not interested`}</ToggleGroupItem>
              </ToggleGroup>
            </li>
          );
        })}
      </ul>

      <p className="text-muted-foreground text-xs">
        <Trans>
          Caught up adds the group's earlier watches to your history. Watchlist adds the show
          without history. Either way, new watches the group logs include you. Not interested leaves
          it out of your library.
        </Trans>
      </p>

      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone} disabled={isPending}>
          <Trans>Skip</Trans>
        </Button>
        <Button
          disabled={isPending}
          onClick={() =>
            mutate({
              groupId,
              items: items.map((i) => ({ titleId: i.title.id, choice: choiceFor(i.title.id) })),
            })
          }
        >
          <Trans>Save</Trans>
        </Button>
      </div>
    </div>
  );
}
