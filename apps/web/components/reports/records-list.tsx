/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import type { ReactNode } from "react";
import Link from "next/link";
// plane imports
import { Button } from "@makeplane/propel/components/button";
import {
  Drawer,
  DrawerClose,
  DrawerHeader,
  DrawerHeaderActions,
  DrawerHeaderContent,
  DrawerPanel,
  DrawerTitle,
} from "@makeplane/propel/components/drawer";
import { Icon } from "@makeplane/propel/components/icon";
import { IconButton } from "@makeplane/propel/components/icon-button";
import { CloseOutline } from "@makeplane/propel/icons";
import { useTranslation } from "@plane/i18n";

export type TListedRecord = {
  id: string;
  name: string;
  /** The second line: who, when and where */
  rest: string;
  value: string;
  /** Missing when the reader can't open it */
  url?: string | null;
};

/** The entries that add up to a number, with a button for the next ones. */
export function RecordsList(props: {
  records: TListedRecord[];
  total: number;
  isLoading: boolean;
  onShowMore: () => void;
}) {
  const { records, total, isLoading, onShowMore } = props;
  // hooks
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-4">
      <p className="text-body-xs-regular text-tertiary">{t("reports.records.count", { count: total })}</p>
      <ul className="flex flex-col divide-y divide-subtle border-y border-subtle">
        {records.map(({ id, name, rest, value, url }) => (
          <li key={id} className="flex items-start justify-between gap-4 py-2.5">
            <span className="flex min-w-0 flex-col gap-0.5">
              {url ? (
                <Link
                  href={url}
                  className="rounded-xs text-body-sm-medium break-words text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent-strong"
                >
                  {name}
                </Link>
              ) : (
                <span className="text-body-sm-medium break-words text-primary">{name}</span>
              )}
              <span className="text-body-xs-regular break-words text-tertiary">{rest}</span>
            </span>
            <span className="shrink-0 text-body-sm-regular text-secondary tabular-nums">{value}</span>
          </li>
        ))}
      </ul>
      {records.length < total && (
        <span className="self-center">
          <Button
            variant="secondary"
            size="md"
            stretch="auto"
            label={t("reports.result.show_more")}
            loading={isLoading}
            onClick={onShowMore}
          />
        </span>
      )}
    </div>
  );
}

/** The panel at the side for what's behind a number. */
export function RecordsPanel(props: {
  isOpen: boolean;
  title: string;
  about: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { isOpen, title, about, onClose, children } = props;
  // hooks
  const { t } = useTranslation();

  return (
    <Drawer
      open={isOpen}
      swipeDirection="right"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DrawerPanel variant="overlay" side="end" size="md" backdrop>
        {isOpen && (
          <>
            <DrawerHeader>
              <DrawerHeaderContent>
                <DrawerTitle>{title}</DrawerTitle>
                {about !== title && <p className="text-body-xs-regular text-tertiary">{about}</p>}
              </DrawerHeaderContent>
              <DrawerHeaderActions side="end">
                <DrawerClose
                  render={
                    <IconButton variant="ghost" size="md" aria-label={t("close")} icon={<Icon icon={CloseOutline} />} />
                  }
                />
              </DrawerHeaderActions>
            </DrawerHeader>
            {children}
          </>
        )}
      </DrawerPanel>
    </Drawer>
  );
}
