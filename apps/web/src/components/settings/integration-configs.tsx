import { Trans } from "@lingui/react/macro";
import { IconExternalLink, IconInfoCircle } from "@tabler/icons-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { listStatus, webhookStatus } from "@sofa/i18n/integration-status";

import { EmbyIcon, JellyfinIcon, KodiIcon, PlexIcon, RadarrIcon, SonarrIcon } from "./icons";
import type { IntegrationConfig } from "./integration-card";

function origin() {
  return typeof window !== "undefined" ? window.location.origin : "";
}

/** Reusable alert banner for integrations that require a subscription. */
function RequirementAlert({ children }: { children: React.ReactNode }) {
  return (
    <Alert className="border-primary/20 bg-primary/5 [&>svg]:text-primary gap-0">
      <IconInfoCircle aria-hidden={true} className="inline-block size-3.5" />
      <AlertDescription className="text-foreground/80">{children}</AlertDescription>
    </Alert>
  );
}

export const INTEGRATION_CONFIGS: IntegrationConfig[] = [
  // ─── Webhook integrations ───────────────────────────────────────
  {
    provider: "plex",
    label: "Plex",
    icon: PlexIcon,
    buildUrl: (token) => `${origin()}/api/webhooks/${token}`,
    urlLabel: "Webhook URL",
    connectedStatus: webhookStatus,
    alert: (
      <RequirementAlert>
        <Trans>
          Requires an active{" "}
          <a
            href="https://www.plex.tv/plex-pass/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground inline-flex items-center gap-0.5 font-medium underline-offset-2 hover:underline"
          >
            Plex Pass
            <IconExternalLink
              aria-hidden={true}
              className="inline-block size-3 translate-y-[-1px]"
            />
          </a>{" "}
          subscription.
        </Trans>
      </RequirementAlert>
    ),
    setupSteps: (
      <>
        <li>
          <Trans>
            Open Plex, go to{" "}
            <a
              href="https://app.plex.tv/desktop/#!/settings/webhooks"
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground inline-flex items-center gap-0.5 font-medium underline-offset-2 hover:underline"
            >
              Settings &gt; Webhooks
              <IconExternalLink
                aria-hidden={true}
                className="inline-block size-3 translate-y-[-1px]"
              />
            </a>
          </Trans>
        </li>
        <li>
          <Trans>
            Click <span className="text-foreground font-medium">Add Webhook</span> and paste the URL
            above
          </Trans>
        </li>
        <li>
          <Trans>
            Sofa will automatically log movies and episodes when you finish watching them
          </Trans>
        </li>
      </>
    ),
    docsUrl: "https://support.plex.tv/hc/en-us/articles/115002267687-Webhooks/",
  },
  {
    provider: "jellyfin",
    label: "Jellyfin",
    icon: JellyfinIcon,
    buildUrl: (token) => `${origin()}/api/webhooks/${token}`,
    urlLabel: "Webhook URL",
    connectedStatus: webhookStatus,
    setupSteps: (
      <>
        <li>
          <Trans>
            Install the{" "}
            <a
              href="https://github.com/jellyfin/jellyfin-plugin-webhook/tree/master"
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground inline-flex items-center gap-0.5 font-medium underline-offset-2 hover:underline"
            >
              Webhook plugin
              <IconExternalLink
                aria-hidden={true}
                className="inline-block size-3 translate-y-[-1px]"
              />
            </a>{" "}
            from Jellyfin's plugin catalog
          </Trans>
        </li>
        <li>
          <Trans>
            Go to{" "}
            <span className="text-foreground font-medium">Dashboard &gt; Plugins &gt; Webhook</span>
          </Trans>
        </li>
        <li>
          <Trans>
            Add a <span className="text-foreground font-medium">Generic Destination</span> and paste
            the URL above
          </Trans>
        </li>
        <li>
          <Trans>
            Enable the <span className="text-foreground font-medium">Playback Stop</span>{" "}
            notification type
          </Trans>
        </li>
        <li>
          <Trans>
            Sofa will automatically log movies and episodes when you finish watching them
          </Trans>
        </li>
      </>
    ),
    docsUrl: "https://jellyfin.org/docs/general/server/notifications/",
  },
  {
    provider: "emby",
    label: "Emby",
    icon: EmbyIcon,
    buildUrl: (token) => `${origin()}/api/webhooks/${token}`,
    urlLabel: "Webhook URL",
    connectedStatus: webhookStatus,
    alert: (
      <RequirementAlert>
        <Trans>
          Requires <span className="text-foreground font-medium">Emby Server 4.7.9+</span> and an
          active{" "}
          <a
            href="https://emby.media/premiere.html"
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground inline-flex items-center gap-0.5 font-medium underline-offset-2 hover:underline"
          >
            Emby Premiere
            <IconExternalLink
              aria-hidden={true}
              className="inline-block size-3 translate-y-[-1px]"
            />
          </a>{" "}
          license.
        </Trans>
      </RequirementAlert>
    ),
    setupSteps: (
      <>
        <li>
          <Trans>
            Open Emby, go to{" "}
            <span className="text-foreground font-medium">Settings &gt; Webhooks</span>
          </Trans>
        </li>
        <li>
          <Trans>Add a new webhook and paste the URL above</Trans>
        </li>
        <li>
          <Trans>
            Enable the <span className="text-foreground font-medium">Playback</span> event category
          </Trans>
        </li>
        <li>
          <Trans>
            Sofa will automatically log movies and episodes when you finish watching them
          </Trans>
        </li>
      </>
    ),
    docsUrl: "https://emby.media/support/articles/Webhooks.html",
  },

  {
    provider: "kodi",
    label: "Kodi",
    icon: KodiIcon,
    buildUrl: (token) => `${origin()}/api/webhooks/${token}`,
    urlLabel: "Webhook URL",
    connectedStatus: webhookStatus,
    setupSteps: (
      <>
        <li>
          <Trans>
            Download the{" "}
            <a
              href="https://github.com/jakejarvis/sofa/releases/latest"
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground inline-flex items-center gap-0.5 font-medium underline-offset-2 hover:underline"
            >
              Sofa add-on zip
              <IconExternalLink
                aria-hidden={true}
                className="inline-block size-3 translate-y-[-1px]"
              />
            </a>{" "}
            from the latest release
          </Trans>
        </li>
        <li>
          <Trans>
            In Kodi, allow <span className="text-foreground font-medium">Unknown sources</span>{" "}
            under{" "}
            <span className="text-foreground font-medium">Settings &gt; System &gt; Add-ons</span>,
            then go to{" "}
            <span className="text-foreground font-medium">
              Settings &gt; Add-ons &gt; Install from zip file
            </span>{" "}
            and pick the downloaded file
          </Trans>
        </li>
        <li>
          <Trans>
            Open the add-on's settings and paste the URL above as the{" "}
            <span className="text-foreground font-medium">Webhook URL</span>
          </Trans>
        </li>
        <li>
          <Trans>
            Sofa will automatically log movies and episodes when you finish watching them
          </Trans>
        </li>
      </>
    ),
    docsUrl: "https://sofa.watch/docs/integrations/kodi",
  },

  // ─── List integrations ──────────────────────────────────────────
  {
    provider: "sonarr",
    label: "Sonarr",
    icon: SonarrIcon,
    buildUrl: (token) => `${origin()}/api/lists/${token}`,
    urlLabel: "Sonarr List URL",
    connectedStatus: listStatus,
    setupSteps: (
      <>
        <li>
          <Trans>
            Open Sonarr, go to{" "}
            <span className="text-foreground font-medium">Settings &gt; Import Lists</span>
          </Trans>
        </li>
        <li>
          <Trans>
            Click <span className="text-foreground font-medium">+</span> and select{" "}
            <span className="text-foreground font-medium">Custom Lists</span>
          </Trans>
        </li>
        <li>
          <Trans>Paste the Sonarr URL above into the List URL field</Trans>
        </li>
        <li>
          <Trans>Set your preferred quality profile and root folder</Trans>
        </li>
        <li>
          <Trans>
            Titles on your Sofa watchlist will be automatically added for download when Sonarr polls
            this list (every 6 hours by default)
          </Trans>
        </li>
      </>
    ),
    docsUrl: "https://wiki.servarr.com/sonarr/settings#import-lists",
  },
  {
    provider: "radarr",
    label: "Radarr",
    icon: RadarrIcon,
    buildUrl: (token) => `${origin()}/api/lists/${token}`,
    urlLabel: "Radarr List URL",
    connectedStatus: listStatus,
    setupSteps: (
      <>
        <li>
          <Trans>
            Open Radarr, go to{" "}
            <span className="text-foreground font-medium">Settings &gt; Import Lists</span>
          </Trans>
        </li>
        <li>
          <Trans>
            Click <span className="text-foreground font-medium">+</span> and select{" "}
            <span className="text-foreground font-medium">Custom Lists</span>
          </Trans>
        </li>
        <li>
          <Trans>Paste the Radarr URL above into the List URL field</Trans>
        </li>
        <li>
          <Trans>Set your preferred quality profile and root folder</Trans>
        </li>
        <li>
          <Trans>
            Titles on your Sofa watchlist will be automatically added for download when Radarr polls
            this list (every 12 hours by default)
          </Trans>
        </li>
      </>
    ),
    docsUrl: "https://wiki.servarr.com/radarr/settings#import-lists",
  },
];
