import type { TablePresentationComposition } from "tome-graph-interfaces";
import { UNASSIGNED_SCOPE_ID } from "tome-graph-interfaces";
import type {
  MemberPageGroupsQuery,
  MemberPageScopeFilter,
  SetMemberProjectionPair,
} from "tome-service-interfaces";
import { memberLinkPerspective } from "./helpers";

/** Projection types a composition's scope layer reads. */
export interface ScopeProjections {
  /** member → scope (direct), or group → scope (`viaGroupProjectionType` set). */
  scopeProjectionType: string;
  /** member → group hop when the scope comes through the member's group. */
  viaGroupProjectionType?: string;
  /** With `viaGroupProjectionType`: member → scope link that also counts. */
  directProjectionType?: string;
}

/** Tab title for members with no scope. */
export function unassignedScopeTitle(composition: TablePresentationComposition): string {
  return composition.scope?.unassignedTitle ?? "Unassigned";
}

export function groupToScopeProjectionType(
  composition: TablePresentationComposition,
  dir: string,
): string | undefined {
  const groups = composition.groups;
  if (!groups?.groupToScopeComposite) return undefined;
  return memberLinkPerspective(
    groups.groupTypeDatabaseId,
    groups.groupToScopeComposite,
    dir,
    `table-presentation "${composition.id}" groupToScope`,
  );
}

export function memberToGroupProjectionType(
  composition: TablePresentationComposition,
  databaseId: string,
  dir: string,
): string | undefined {
  const groups = composition.groups;
  if (!groups) return undefined;
  return memberLinkPerspective(
    databaseId,
    groups.memberToGroupComposite,
    dir,
    `table-presentation "${composition.id}" groups`,
  );
}

export function scopeProjections(
  composition: TablePresentationComposition,
  databaseId: string,
  dir: string,
): ScopeProjections | undefined {
  const scope = composition.scope;
  if (!scope) return undefined;
  if (scope.viaGroups) {
    const viaGroup = memberToGroupProjectionType(composition, databaseId, dir);
    const groupToScope = groupToScopeProjectionType(composition, dir);
    if (!viaGroup || !groupToScope) {
      throw new Error(
        `table-presentation "${composition.id}" scope.viaGroups: needs groups.groupToScopeComposite`,
      );
    }
    const direct = scope.memberToScopeComposite
      ? memberLinkPerspective(
          databaseId,
          scope.memberToScopeComposite,
          dir,
          `table-presentation "${composition.id}" scope`,
        )
      : undefined;
    return {
      scopeProjectionType: groupToScope,
      viaGroupProjectionType: viaGroup,
      ...(direct ? { directProjectionType: direct } : {}),
    };
  }
  if (!scope.memberToScopeComposite) {
    throw new Error(`table-presentation "${composition.id}" scope: no scope source`);
  }
  return {
    scopeProjectionType: memberLinkPerspective(
      databaseId,
      scope.memberToScopeComposite,
      dir,
      `table-presentation "${composition.id}" scope`,
    ),
  };
}

/** Member-page scope filter for the active tab (`UNASSIGNED_SCOPE_ID` selects scope-less members). */
export function memberPageScopeFilter(
  composition: TablePresentationComposition,
  databaseId: string,
  dir: string,
  activeScopeId: string | undefined,
): MemberPageScopeFilter | undefined {
  if (!activeScopeId) return undefined;
  const projections = scopeProjections(composition, databaseId, dir);
  if (!projections) return undefined;
  const unassigned =
    activeScopeId === UNASSIGNED_SCOPE_ID && Boolean(projections.viaGroupProjectionType);
  return {
    projectionType: projections.scopeProjectionType,
    scopeNodeId: unassigned ? "" : activeScopeId,
    ...(projections.viaGroupProjectionType
      ? { viaGroupProjectionType: projections.viaGroupProjectionType }
      : {}),
    ...(projections.directProjectionType
      ? { directProjectionType: projections.directProjectionType }
      : {}),
    ...(unassigned ? { unassigned: true } : {}),
  };
}

export function memberPageGroupsQuery(
  composition: TablePresentationComposition,
  databaseId: string,
  dir: string,
  groupSetProjections: SetMemberProjectionPair[],
  activeScopeId: string | undefined,
): MemberPageGroupsQuery | undefined {
  const groups = composition.groups;
  if (!groups) return undefined;
  return {
    memberToGroupProjectionType: memberToGroupProjectionType(composition, databaseId, dir)!,
    groupTypeDatabaseId: groups.groupTypeDatabaseId,
    groupSetProjections,
    groupToScopeProjectionType: groupToScopeProjectionType(composition, dir),
    // The Unassigned tab's sentinel matches no group, so every row falls in the Unassigned group.
    scopeNodeId: activeScopeId,
    canonicalGroupByTitle: groups.canonicalGroupByTitle !== false,
  };
}

/** Member-side projection whose edge carries the intrinsic `order`, when not the set edge. */
export function sequenceProjectionType(
  composition: TablePresentationComposition,
  databaseId: string,
  dir: string,
): string | undefined {
  const composite = composition.sequence?.memberToSequenceComposite;
  if (!composite) return undefined;
  return memberLinkPerspective(
    databaseId,
    composite,
    dir,
    `table-presentation "${composition.id}" sequence`,
  );
}
