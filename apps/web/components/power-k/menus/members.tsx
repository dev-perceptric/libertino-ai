/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Command } from "cmdk";
import { observer } from "mobx-react";
// plane imports

import { Avatar } from "@makeplane/propel/components/avatar";
import { getFileURL } from "@plane/utils";
// components
import { useAwayHint } from "@/components/time-off/away-hint";
// hooks
import { useMember } from "@/hooks/store/use-member";
// local imports
import { PowerKModalCommandItem } from "../ui/modal/command-item";

type Props = {
  handleSelect: (assigneeId: string) => void;
  heading?: string;
  userIds: string[] | undefined;
  value: string[];
};

export const PowerKMembersMenu = observer(function PowerKMembersMenu(props: Props) {
  const { handleSelect, heading, userIds, value } = props;
  // store hooks
  const { getUserDetails } = useMember();
  // hooks
  const getAwayHint = useAwayHint();

  return (
    <Command.Group heading={heading}>
      {userIds?.map((memberId) => {
        const memberDetails = getUserDetails(memberId);
        if (!memberDetails) return;
        const awayHint = getAwayHint(memberId);

        return (
          <PowerKModalCommandItem
            key={memberId}
            iconNode={
              <Avatar
                alt={memberDetails?.display_name}
                fallback={memberDetails?.display_name?.[0]?.toUpperCase()}
                src={getFileURL(memberDetails?.avatar_url ?? "")}
                size="xs"
              />
            }
            isSelected={value.includes(memberId)}
            label={
              awayHint ? (
                <>
                  {memberDetails.display_name} <span className="text-tertiary">{awayHint}</span>
                </>
              ) : (
                memberDetails.display_name
              )
            }
            onSelect={() => handleSelect(memberId)}
          />
        );
      })}
    </Command.Group>
  );
});
