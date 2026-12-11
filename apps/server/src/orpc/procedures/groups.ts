import type { GroupOutputType } from "@sofa/api/schemas";
import {
  acceptGroupInvite,
  catchUp as catchUpMember,
  createGroup,
  createGroupInvite,
  getMyGroup,
  getTitleGroupState,
  leaveGroup,
  listGroupInvites,
  listSharedTitles,
  previewGroupInvite,
  removeGroupMember,
  renameGroup,
  reviewSharedTitles as applyReview,
  revokeInvite as revokeGroupInvite,
  setAutoShare as setGroupAutoShare,
  setFollowing as setTitleFollowing,
  shareLibraryTitles,
  shareTitle,
  unshareTitle,
  type GroupDetails,
} from "@sofa/core/groups";
import { tmdbImageUrl } from "@sofa/tmdb/image";

import { os } from "../context";
import { authed } from "../middleware";

function toGroupOutput(group: GroupDetails): GroupOutputType {
  return {
    id: group.id,
    name: group.name,
    createdAt: group.createdAt.toISOString(),
    members: group.members.map((m) => ({ ...m, joinedAt: m.joinedAt.toISOString() })),
  };
}

function toInviteOutput(invite: {
  id: string;
  createdAt: Date;
  expiresAt: Date;
  createdBy: string | null;
}) {
  return {
    id: invite.id,
    createdAt: invite.createdAt.toISOString(),
    expiresAt: invite.expiresAt.toISOString(),
    createdBy: invite.createdBy,
  };
}

export const mine = os.groups.mine.use(authed).handler(({ context }) => {
  const group = getMyGroup(context.user.id);
  return { group: group ? toGroupOutput(group) : null };
});

export const create = os.groups.create
  .use(authed)
  .handler(({ input, context }) => toGroupOutput(createGroup(context.user.id, input.name)));

export const rename = os.groups.rename.use(authed).handler(({ input, context }) => {
  renameGroup(context.user.id, input.groupId, input.name);
});

export const setAutoShare = os.groups.setAutoShare.use(authed).handler(({ input, context }) => {
  setGroupAutoShare(context.user.id, input.groupId, input.enabled);
});

export const leave = os.groups.leave.use(authed).handler(({ input, context }) => {
  leaveGroup(context.user.id, input.groupId);
});

export const removeMember = os.groups.removeMember.use(authed).handler(({ input, context }) => {
  removeGroupMember(context.user.id, input.groupId, input.userId);
});

export const invites = os.groups.invites.use(authed).handler(({ input, context }) => ({
  items: listGroupInvites(context.user.id, input.groupId).map(toInviteOutput),
}));

export const createInvite = os.groups.createInvite.use(authed).handler(({ input, context }) => {
  const invite = createGroupInvite(context.user.id, input.groupId);
  return { ...toInviteOutput({ ...invite, createdBy: context.user.id }), token: invite.token };
});

export const revokeInvite = os.groups.revokeInvite.use(authed).handler(({ input, context }) => {
  revokeGroupInvite(context.user.id, input.groupId, input.inviteId);
});

export const previewInvite = os.groups.previewInvite.use(authed).handler(({ input, context }) => {
  const preview = previewGroupInvite(context.user.id, input.token);
  return {
    group: toGroupOutput(preview.group),
    expiresAt: preview.expiresAt.toISOString(),
    alreadyMember: preview.alreadyMember,
  };
});

export const acceptInvite = os.groups.acceptInvite
  .use(authed)
  .handler(({ input, context }) => toGroupOutput(acceptGroupInvite(context.user.id, input.token)));

export const share = os.groups.share.use(authed).handler(({ input, context }) => {
  shareTitle(context.user.id, input.groupId, input.titleId);
});

export const shareLibrary = os.groups.shareLibrary
  .use(authed)
  .handler(({ input, context }) =>
    shareLibraryTitles(context.user.id, input.groupId, input.filters, input.share),
  );

export const unshare = os.groups.unshare.use(authed).handler(({ input, context }) => {
  unshareTitle(context.user.id, input.groupId, input.titleId);
});

export const setFollowing = os.groups.setFollowing.use(authed).handler(({ input, context }) => {
  setTitleFollowing(
    context.user.id,
    input.groupId,
    input.titleId,
    input.userId ?? context.user.id,
    input.follow,
  );
});

export const sharedTitles = os.groups.sharedTitles.use(authed).handler(({ input, context }) => ({
  items: listSharedTitles(context.user.id, input.groupId).map((item) => ({
    title: { ...item.title, posterPath: tmdbImageUrl(item.title.posterPath, "posters") },
    sharedBy: item.sharedBy,
    sharedAt: item.sharedAt.toISOString(),
    followerIds: item.followerIds,
    myStatus: item.myStatus,
    myWatched: item.myWatched,
    groupWatched: item.groupWatched,
    total: item.total,
    catchUpCount: item.catchUpCount,
  })),
}));

export const titleState = os.groups.titleState.use(authed).handler(({ input, context }) => {
  const state = getTitleGroupState(context.user.id, input.id);
  if (!state) return { state: null };
  return { state: { ...state, sharedAt: state.sharedAt?.toISOString() ?? null } };
});

export const catchUp = os.groups.catchUp
  .use(authed)
  .handler(({ input, context }) =>
    catchUpMember(context.user.id, input.groupId, input.titleId, input.userId ?? context.user.id),
  );

export const reviewSharedTitles = os.groups.reviewSharedTitles
  .use(authed)
  .handler(({ input, context }) => {
    applyReview(context.user.id, input.groupId, input.userId ?? context.user.id, input.items);
  });
