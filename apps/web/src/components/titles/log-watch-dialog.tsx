import { useLingui } from "@lingui/react/macro";
import { IconHistory } from "@tabler/icons-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { ParticipantPicker } from "@/components/groups/participant-picker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSession } from "@/lib/auth/client";
import { getErrorMessage } from "@/lib/error-messages";
import { orpc } from "@/lib/orpc/client";
import { invalidateTrackingQueries } from "@/lib/orpc/invalidate";

import { useTitleGroupState } from "./title-group-button";

function todayLocal() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * Resolve the picked date/time to a timestamp. Date-only watches land at local noon (matching
 * imported date-only watches), clamped to `now` when noon hasn't happened yet today. Returns
 * null for an invalid or future result.
 */
export function resolveWatchedAt(date: string, time: string, now: Date): Date | null {
  if (time) {
    const picked = new Date(`${date}T${time}:00`);
    if (Number.isNaN(picked.getTime()) || picked > now) return null;
    return picked;
  }
  const noon = new Date(`${date}T12:00:00`);
  if (Number.isNaN(noon.getTime())) return null;
  return noon > now ? now : noon;
}

/** Log a watch of a movie on a chosen date (and optional time). */
export function LogWatchDialog({ titleId }: { titleId: string }) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(todayLocal);
  const [time, setTime] = useState("");
  const groupState = useTitleGroupState();
  const { data: session } = useSession();
  const others = (groupState?.members ?? []).filter((m) => m.id !== session?.user.id);
  const [participantIds, setParticipantIds] = useState<string[]>([]);

  const { mutate, isPending } = useMutation(
    orpc.tracking.logWatch.mutationOptions({
      onSuccess: async () => {
        toast.success(t`Watch logged`);
        setOpen(false);
        await invalidateTrackingQueries(queryClient);
      },
      onError: (err) => {
        toast.error(getErrorMessage(err, t`Failed to log watch`));
      },
    }),
  );

  function handleOpenChange(next: boolean) {
    if (next) {
      setDate(todayLocal());
      setTime("");
      setParticipantIds(
        (groupState?.defaultParticipantIds ?? []).filter((id) => id !== session?.user.id),
      );
    }
    setOpen(next);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!date || isPending) return;
    const watchedAt = resolveWatchedAt(date, time, new Date());
    if (!watchedAt) {
      toast.error(t`That time is in the future`);
      return;
    }
    mutate({
      kind: "movie",
      id: titleId,
      watchedAt: watchedAt.toISOString(),
      // Without a group, leave participants to the server (just you).
      ...(groupState ? { participantIds } : {}),
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="h-9 rounded-lg px-4 text-sm active:scale-[0.97]"
        onClick={() => handleOpenChange(true)}
      >
        <IconHistory aria-hidden={true} className="size-3.5" />
        {t`Log a watch…`}
      </Button>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent>
          <form onSubmit={handleSubmit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>{t`Log a watch`}</DialogTitle>
              <DialogDescription>{t`Record when you watched this.`}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="log-watch-date">{t`Date`}</Label>
                <Input
                  id="log-watch-date"
                  type="date"
                  required
                  value={date}
                  max={todayLocal()}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="log-watch-time">{t`Time (optional)`}</Label>
                <Input
                  id="log-watch-time"
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                />
              </div>
              <ParticipantPicker
                members={others}
                selectedIds={participantIds}
                onChange={setParticipantIds}
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={isPending || !date}>
                {t`Log watch`}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
